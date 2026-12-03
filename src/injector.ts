import {
  AmbiguousDependencyError,
  CircularDependencyError,
  IntegrityError,
  InvalidProviderError,
  UnknownDependencyError,
  UnresolvedTypeError,
} from "./errors.js";
import { isErasedType } from "./metadata.js";
import { ModuleRef, type ModuleResolver } from "./module-ref.js";
import type { ModuleGraph, ModuleRecord, NormalizedProvider } from "./scanner.js";
import { Scope, isPromise, tokenName, type InjectionToken, type ResolveOptions } from "./types.js";

interface Location {
  module: ModuleRecord;
  provider: NormalizedProvider;
}

interface Flags {
  sync: boolean;
  optional: boolean;
  forward: boolean;
  consumer?: NormalizedProvider;
  parameterIndex?: number;
}

interface Slot {
  ready: boolean;
  current: unknown;
}

export class Injector implements ModuleResolver {
  private readonly cache = new Map<NormalizedProvider, { value: unknown }>();
  private readonly constructing = new Set<NormalizedProvider>();
  private readonly cycles = new Map<NormalizedProvider, object>();
  private readonly slots = new Map<NormalizedProvider, Slot>();
  private readonly stack: Location[] = [];
  private readonly lifecycle: unknown[] = [];
  private readonly tracked = new Set<unknown>();
  private closed = false;

  constructor(private readonly graph: ModuleGraph) {
    for (const module of graph.modules) {
      if (module.providers.has(ModuleRef)) continue;
      const record = module;
      record.providers.set(ModuleRef, {
        kind: "factory",
        token: ModuleRef,
        scope: Scope.SINGLETON,
        dependencies: [],
        useFactory: () => new ModuleRef(record, this),
      });
    }
  }

  async initialize(): Promise<void> {
    try {
      for (const module of this.graph.modules) {
        for (const provider of module.providers.values()) {
          if (provider.scope === Scope.TRANSIENT || provider.kind === "existing") continue;
          await this.create({ module, provider }, { sync: false, optional: false, forward: false });
        }
      }
    } catch (error) {
      await this.destroyQuietly(this.lifecycle);
      throw error;
    }

    const started: unknown[] = [];
    try {
      for (const instance of this.lifecycle.slice()) {
        if (isOnModuleInit(instance)) await instance.onModuleInit();
        started.push(instance);
      }
    } catch (error) {
      await this.destroyQuietly(started);
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.destroyAll(this.lifecycle);
  }

  get<T>(module: ModuleRecord, token: InjectionToken<T>, options?: ResolveOptions): T | undefined {
    const value = this.instantiate(module, token, {
      sync: true,
      optional: options?.optional === true,
      forward: false,
    });
    if (isPromise(value)) {
      void value.then(undefined, () => {});
      throw new IntegrityError(`${tokenName(token)} is asynchronous. Use resolve() instead of get().`);
    }
    return value as T;
  }

  async resolve<T>(
    module: ModuleRecord,
    token: InjectionToken<T>,
    options?: ResolveOptions,
  ): Promise<T | undefined> {
    return (await this.instantiate(module, token, {
      sync: false,
      optional: options?.optional === true,
      forward: false,
    })) as T | undefined;
  }

  private instantiate(module: ModuleRecord, token: InjectionToken, flags: Flags): unknown {
    const located = this.locate(module, token);
    if (!located) {
      if (flags.optional) return undefined;
      throw this.unknownDependency(module, token, flags);
    }
    return this.create(located, flags);
  }

  private locate(module: ModuleRecord, token: InjectionToken): Location | undefined {
    const own = module.providers.get(token);
    if (own) return { module, provider: own };

    const imported = this.unique(module, token, this.exportedBy(module.imports, token));
    if (imported) return imported;

    const globals = this.graph.globals.filter((global) => global !== module);
    return this.unique(module, token, this.exportedBy(globals, token));
  }

  private exportedBy(modules: ModuleRecord[], token: InjectionToken): Location[] {
    const found: Location[] = [];
    const seen = new Set<ModuleRecord>();
    for (const module of modules) this.walkExports(module, token, found, seen);
    return found;
  }

  private walkExports(
    module: ModuleRecord,
    token: InjectionToken,
    found: Location[],
    seen: Set<ModuleRecord>,
  ): void {
    if (seen.has(module)) return;
    seen.add(module);

    if (module.exportedTokens.has(token)) {
      const provider = module.providers.get(token);
      if (provider) found.push({ module, provider });
      else {
        for (const imported of module.imports) this.walkExports(imported, token, found, seen);
      }
    }

    for (const reexported of module.reexportedModules) {
      this.walkExports(reexported, token, found, seen);
    }
  }

  private unique(module: ModuleRecord, token: InjectionToken, locations: Location[]): Location | undefined {
    const providers = new Set<NormalizedProvider>();
    const unique: Location[] = [];
    for (const location of locations) {
      if (providers.has(location.provider)) continue;
      providers.add(location.provider);
      unique.push(location);
    }
    if (unique.length === 0) return undefined;
    if (unique.length === 1) return unique[0];
    const names = unique.map((location) => location.module.name).join(", ");
    throw new AmbiguousDependencyError(
      `${tokenName(token)} is exported by more than one module visible to ${module.name}: ${names}.`,
    );
  }

  private create(location: Location, flags: Flags): unknown {
    const { provider } = location;

        if (provider.scope !== Scope.TRANSIENT) {
      const cached = this.cache.get(provider);
      if (cached) return cached.value;
    }

    if (this.constructing.has(provider)) {
      if (flags.forward && this.cycles.has(provider)) return this.cycles.get(provider);
      throw new CircularDependencyError(this.formatCycle(location));
    }

    if (provider.kind === "value") {
      this.cache.set(provider, { value: provider.useValue });
      this.track(provider.useValue, provider.scope);
      return provider.useValue;
    }

    if (provider.kind === "existing") return this.createAlias(location, flags);

    this.constructing.add(provider);
    this.stack.push(location);
    let settled = false;

    const cleanup = () => {
      this.constructing.delete(provider);
      this.cycles.delete(provider);
      const index = this.stack.lastIndexOf(location);
      if (index >= 0) this.stack.splice(index, 1);
    };
    const succeed = (instance: unknown) => {
      if (settled) return instance;
      settled = true;
      const slot = this.slots.get(provider);
      if (slot) {
        slot.current = instance;
        slot.ready = true;
      }
      if (provider.scope !== Scope.TRANSIENT) this.cache.set(provider, { value: instance });
      this.track(instance, provider.scope);
      cleanup();
      return instance;
    };
    const fail = (error: unknown): never => {
      if (!settled) {
        settled = true;
        this.slots.delete(provider);
        cleanup();
      }
      throw error;
    };

    try {
      if (provider.kind === "class") {
        const slot: Slot = { ready: false, current: undefined };
        this.slots.set(provider, slot);
        this.cycles.set(provider, cycleProxy(slot, provider.useClass.prototype, tokenName(provider.token)));
      }

      const dependencies = this.collectDependencies(location, flags.sync);
      if (isPromise(dependencies)) {
        if (flags.sync) {
          void dependencies.then(undefined, () => {});
          throw new IntegrityError(`${tokenName(provider.token)} is asynchronous. Use resolve() instead of get().`);
        }
        return dependencies.then(
          (deps) => this.invoke(provider, deps, flags.sync, succeed, fail),
          (error) => fail(error),
        );
      }
      return this.invoke(provider, dependencies, flags.sync, succeed, fail);
    } catch (error) {
      fail(error);
    }
  }

  private createAlias(location: Location, flags: Flags): unknown {
    const provider = location.provider;
    if (provider.kind !== "existing") {
      throw new IntegrityError(`Expected an alias provider for ${tokenName(provider.token)}.`);
    }

    this.constructing.add(provider);
    this.stack.push(location);
    const done = () => {
      this.constructing.delete(provider);
      const index = this.stack.lastIndexOf(location);
      if (index >= 0) this.stack.splice(index, 1);
    };

    try {
      const target = provider.loadExisting();
      const value = this.instantiate(location.module, target as InjectionToken, {
        sync: flags.sync,
        optional: flags.optional,
        forward: flags.forward,
        consumer: provider,
      });
      if (isPromise(value)) {
        if (flags.sync) {
          void value.then(undefined, () => {});
          done();
          throw new IntegrityError(`${tokenName(provider.token)} is asynchronous. Use resolve() instead of get().`);
        }
        return value.then(
          (resolved) => {
            done();
            return resolved;
          },
          (error) => {
            done();
            throw error;
          },
        );
      }
      done();
      return value;
    } catch (error) {
      done();
      throw error;
    }
  }

  private invoke(
    provider: Extract<NormalizedProvider, { kind: "class" | "factory" }>,
    deps: unknown[],
    sync: boolean,
    succeed: (instance: unknown) => unknown,
    fail: (error: unknown) => never,
  ): unknown {
    let produced: unknown;
    try {
      produced = provider.kind === "class" ? new provider.useClass(...deps) : provider.useFactory(...deps);
    } catch (error) {
      fail(error);
    }

    if (isPromise(produced)) {
      if (sync) {
        void produced.then(undefined, () => {});
        fail(new IntegrityError(`${tokenName(provider.token)} is asynchronous. Use resolve() instead of get().`));
      }
      return produced.then(
        (value) => succeed(value),
        (error) => fail(error),
      );
    }
    return succeed(produced);
  }

  private collectDependencies(location: Location, sync: boolean): unknown[] | Promise<unknown[]> {
    const provider = location.provider;
    if (provider.kind !== "class" && provider.kind !== "factory") return [];

    const values: unknown[] = [];
    const next = (index: number): unknown[] | Promise<unknown[]> => {
      if (index >= provider.dependencies.length) return values;
      const spec = provider.dependencies[index];
      if (!spec) return values;
      const step = this.dependencyValue(location.module, provider, spec, sync);
      if (isPromise(step)) {
        return step.then((value) => {
          values.push(value);
          return next(index + 1);
        });
      }
      values.push(step);
      return next(index + 1);
    };
    return next(0);
  }

  private dependencyValue(
    module: ModuleRecord,
    provider: NormalizedProvider,
    spec: { index: number; optional: boolean; forward: boolean; ownerName: string; load: () => unknown },
    sync: boolean,
  ): unknown {
    let loaded: unknown;
    try {
      loaded = spec.load();
    } catch (error) {
      if (error instanceof IntegrityError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new UnresolvedTypeError(
        `Cannot resolve parameter [${spec.index}] of ${spec.ownerName}: ${message}.`,
      );
    }

    if (isErasedType(loaded)) {
      const emitted = typeof loaded === "function" ? loaded.name || "Object" : String(loaded);
      throw new UnresolvedTypeError(
        `Cannot resolve parameter [${spec.index}] of ${spec.ownerName}. ` +
          `The emitted type is ${emitted}, so it cannot be used as an injection token. ` +
          `Annotate the parameter with @Inject(token). Interfaces, type aliases, and import type are erased. ` +
          `Combine it with @Optional() when the dependency may be missing.`,
      );
    }

    if (typeof loaded !== "string" && typeof loaded !== "symbol" && typeof loaded !== "function") {
      throw new InvalidProviderError(
        `Parameter [${spec.index}] of ${spec.ownerName} resolved to ${typeof loaded}. Tokens must be a class, string, or symbol.`,
      );
    }

    return this.instantiate(module, loaded as InjectionToken, {
      sync,
      optional: spec.optional,
      forward: spec.forward,
      consumer: provider,
      parameterIndex: spec.index,
    });
  }

  private unknownDependency(module: ModuleRecord, token: InjectionToken, flags: Flags): UnknownDependencyError {
    const path = [...this.stack.map((frame) => this.frameName(frame)), tokenName(token)];
    const subject =
      flags.parameterIndex !== undefined && flags.consumer
        ? `parameter [${flags.parameterIndex}] of ${tokenName(flags.consumer.token)}`
        : tokenName(token);
    return new UnknownDependencyError(
      token,
      `Cannot resolve ${subject} in module ${module.name}. ` +
        `${tokenName(token)} is not provided by ${module.name}, not exported by its imports, and not exported by a global module. ` +
        `Dependency path: ${path.join(" -> ")}.`,
    );
  }

  private formatCycle(location: Location): string {
    const names = [...this.stack.map((frame) => this.frameName(frame)), this.frameName(location)];
    return (
      `Circular dependency: ${names.join(" -> ")}. ` +
      `Break the cycle with @Inject(forwardRef(() => Token)) on the constructor parameter. ` +
      `The forwarded object can be stored during construction and used after both constructors finish.`
    );
  }

  private frameName(location: Location): string {
    return `${tokenName(location.provider.token)} (${location.module.name})`;
  }

  private track(instance: unknown, scope: Scope): void {
    if (scope === Scope.TRANSIENT) return;
    if (typeof instance !== "object" || instance === null) return;
    if (this.tracked.has(instance)) return;
    this.tracked.add(instance);
    this.lifecycle.push(instance);
  }

  private async destroyAll(instances: unknown[]): Promise<void> {
    for (const instance of instances.slice().reverse()) {
      if (isOnModuleDestroy(instance)) await instance.onModuleDestroy();
    }
  }

  private async destroyQuietly(instances: unknown[]): Promise<void> {
    try {
      await this.destroyAll(instances);
    } catch {
      // Preserve the error that started shutdown.
    }
  }
}

function cycleProxy(slot: Slot, prototype: object, name: string): object {
  return new Proxy(Object.create(prototype), {
    get(_target, property) {
      // Promise detection reads `.then`. During construction that must not
      // touch the unfinished instance, or the proxy is treated as a Promise.
      if (property === "then" && !slot.ready) return undefined;
      const real = ready(slot, name);
      const value = Reflect.get(real, property, real);
      return typeof value === "function" ? value.bind(real) : value;
    },
    set(_target, property, value) {
      return Reflect.set(ready(slot, name), property, value);
    },
    has(_target, property) {
      return Reflect.has(ready(slot, name), property);
    },
    getPrototypeOf() {
      return slot.ready && typeof slot.current === "object" && slot.current !== null
        ? Object.getPrototypeOf(slot.current)
        : prototype;
    },
    ownKeys() {
      return Reflect.ownKeys(ready(slot, name));
    },
    getOwnPropertyDescriptor(_target, property) {
      const descriptor = Object.getOwnPropertyDescriptor(ready(slot, name), property);
      if (descriptor) descriptor.configurable = true;
      return descriptor;
    },
  });
}

function ready(slot: Slot, name: string): object {
  if (!slot.ready || typeof slot.current !== "object" || slot.current === null) {
    throw new IntegrityError(
      `${name} is still being constructed. ` +
        `A circular dependency can be stored in the constructor and used after both constructors finish.`,
    );
  }
  return slot.current;
}

function isOnModuleInit(value: unknown): value is { onModuleInit(): void | Promise<void> } {
  return typeof value === "object" && value !== null && typeof (value as { onModuleInit?: unknown }).onModuleInit === "function";
}

function isOnModuleDestroy(value: unknown): value is { onModuleDestroy(): void | Promise<void> } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { onModuleDestroy?: unknown }).onModuleDestroy === "function"
  );
}
