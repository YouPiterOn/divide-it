import { GLOBAL_METADATA, MODULE_METADATA, readScope } from "./decorators.js";
import { InvalidModuleError, InvalidProviderError, UnknownExportError } from "./errors.js";
import { isErasedType, readConstructorDependencies, readFactoryDependencies, type DependencySpec } from "./metadata.js";
import {
  Scope,
  isDynamicModule,
  isForwardReference,
  isPromise,
  isType,
  providerKind,
  tokenName,
  type DynamicModule,
  type InjectionToken,
  type ModuleExport,
  type ModuleImport,
  type ModuleMetadata,
  type Provider,
  type Type,
} from "./types.js";

export type NormalizedProvider =
  | {
      kind: "class";
      token: InjectionToken;
      scope: Scope;
      useClass: Type;
      dependencies: DependencySpec[];
    }
  | {
      kind: "value";
      token: InjectionToken;
      scope: typeof Scope.SINGLETON;
      useValue: unknown;
    }
  | {
      kind: "factory";
      token: InjectionToken;
      scope: Scope;
      useFactory: (...args: unknown[]) => unknown;
      dependencies: DependencySpec[];
    }
  | {
      kind: "existing";
      token: InjectionToken;
      scope: typeof Scope.SINGLETON;
      loadExisting: () => unknown;
    };

export interface ModuleRecord {
  id: string;
  name: string;
  metatype: Type;
  dynamicSource?: DynamicModule;
  global: boolean;
  imports: ModuleRecord[];
  providers: Map<InjectionToken, NormalizedProvider>;
  exportedTokens: Set<InjectionToken>;
  reexportedModules: ModuleRecord[];
}

export interface ModuleGraph {
  root: ModuleRecord;
  modules: ModuleRecord[];
  globals: ModuleRecord[];
}

const sourceIds = new WeakMap<object, string>();
let nextSourceId = 0;

export async function scan(root: ModuleImport): Promise<ModuleGraph> {
  const modules = new Map<string, ModuleRecord>();
  const exportsByModule = new Map<ModuleRecord, ModuleExport[]>();

  const visit = async (input: unknown): Promise<ModuleRecord> => {
    const source = await unwrapModule(input);
    const id = sourceId(source);
    const existing = modules.get(id);
    if (existing) return existing;

    const described = describeModule(source);
    const record: ModuleRecord = {
      id,
      name: described.metatype.name || "AnonymousModule",
      metatype: described.metatype,
      dynamicSource: described.dynamicSource,
      global: described.global,
      imports: [],
      providers: new Map(),
      exportedTokens: new Set(),
      reexportedModules: [],
    };
    modules.set(id, record);
    exportsByModule.set(record, described.exports);

    for (const provider of described.providers) {
      const normalized = normalizeProvider(provider, record.name);
      if (record.providers.has(normalized.token)) {
        throw new InvalidProviderError(
          `${record.name} registers ${tokenName(normalized.token)} more than once.`,
        );
      }
      record.providers.set(normalized.token, normalized);
    }

    for (const imported of described.imports) {
      const child = await visit(imported);
      if (child !== record && !record.imports.includes(child)) {
        record.imports.push(child);
      }
    }

    return record;
  };

  const rootRecord = await visit(root);

  for (const [record, exported] of exportsByModule) {
    linkExports(record, exported);
  }
  for (const record of modules.values()) {
    validateExports(record);
  }

  const list = [...modules.values()];
  return {
    root: rootRecord,
    modules: list,
    globals: list.filter((module) => module.global),
  };
}

function linkExports(record: ModuleRecord, exported: ModuleExport[]): void {
  for (const item of exported) {
    const unwrapped = unwrapSync(item);
    if (isDynamicModule(unwrapped)) {
      const matches = record.imports.filter((imported) => imported.dynamicSource === unwrapped);
      if (matches.length === 0) {
        throw new UnknownExportError(`${record.name} exports a dynamic module that it does not import.`);
      }
      pushUnique(record.reexportedModules, matches);
      continue;
    }

    if (isType(unwrapped) && hasModuleMetadata(unwrapped)) {
      const matches = record.imports.filter((imported) => imported.metatype === unwrapped);
      if (matches.length > 0) {
        pushUnique(record.reexportedModules, matches);
        continue;
      }
    }

    assertToken(unwrapped, `${record.name} exports`);
    record.exportedTokens.add(unwrapped);
  }
}

function validateExports(record: ModuleRecord): void {
  for (const token of record.exportedTokens) {
    if (record.providers.has(token)) continue;
    const visible = record.imports.some((imported) => isExportedBy(imported, token, new Set()));
    if (!visible) {
      throw new UnknownExportError(
        `${record.name} exports ${tokenName(token)}, but that token is neither provided by ${record.name} nor exported by a module it imports.`,
      );
    }
  }
}

function isExportedBy(module: ModuleRecord, token: InjectionToken, seen: Set<ModuleRecord>): boolean {
  if (seen.has(module)) return false;
  seen.add(module);
  if (module.exportedTokens.has(token)) {
    if (module.providers.has(token)) return true;
    if (module.imports.some((imported) => isExportedBy(imported, token, seen))) return true;
  }
  return module.reexportedModules.some((reexported) => isExportedBy(reexported, token, seen));
}

function normalizeProvider(provider: Provider, moduleName: string): NormalizedProvider {
  if (isType(provider)) {
    return {
      kind: "class",
      token: provider,
      scope: scopeOf(provider),
      useClass: provider,
      dependencies: readConstructorDependencies(provider),
    };
  }

  if (typeof provider !== "object" || provider === null || !("provide" in provider)) {
    throw new InvalidProviderError(`A provider in ${moduleName} is not a class or a provider object.`);
  }

  assertToken(provider.provide, moduleName);
  const token = provider.provide;
  const kind = providerKind(provider);
  if (!kind) {
    throw new InvalidProviderError(
      `Provider ${tokenName(token)} in ${moduleName} must set exactly one of useClass, useValue, useFactory, or useExisting.`,
    );
  }

  if (kind === "useClass") {
    const { useClass, scope } = provider as { useClass: unknown; scope?: Scope };
    if (!isType(useClass)) {
      throw new InvalidProviderError(`useClass for ${tokenName(token)} in ${moduleName} must be a class.`);
    }
    return {
      kind: "class",
      token,
      scope: scopeOf(useClass, scope),
      useClass,
      dependencies: readConstructorDependencies(useClass),
    };
  }

  if (kind === "useValue") {
    return {
      kind: "value",
      token,
      scope: Scope.SINGLETON,
      useValue: (provider as { useValue: unknown }).useValue,
    };
  }

  if (kind === "useFactory") {
    const factory = provider as {
      useFactory: unknown;
      inject?: unknown;
      scope?: Scope;
    };
    if (typeof factory.useFactory !== "function") {
      throw new InvalidProviderError(`useFactory for ${tokenName(token)} in ${moduleName} must be a function.`);
    }
    if (factory.inject !== undefined && !Array.isArray(factory.inject)) {
      throw new InvalidProviderError(`inject for ${tokenName(token)} in ${moduleName} must be an array.`);
    }
    return {
      kind: "factory",
      token,
      scope: normalizeScope(factory.scope, tokenName(token)),
      useFactory: factory.useFactory as (...args: unknown[]) => unknown,
      dependencies: readFactoryDependencies(
        Array.isArray(factory.inject) ? factory.inject : undefined,
        tokenName(token),
      ),
    };
  }

  const existing = (provider as { useExisting: unknown }).useExisting;
  return {
    kind: "existing",
    token,
    scope: Scope.SINGLETON,
    loadExisting: () => {
      const target = isForwardReference(existing) ? existing.forwardRef() : existing;
      if (isErasedType(target)) {
        throw new InvalidProviderError(
          `useExisting for ${tokenName(token)} in ${moduleName} did not resolve to a token.`,
        );
      }
      assertToken(target, `useExisting for ${tokenName(token)} in ${moduleName}`);
      return target;
    },
  };
}

function scopeOf(ctor: Type, override?: Scope): Scope {
  return normalizeScope(override ?? readScope(ctor), ctor.name || "AnonymousClass");
}

function normalizeScope(scope: Scope | undefined, owner: string): Scope {
  const resolved = scope ?? Scope.SINGLETON;
  if (resolved !== Scope.SINGLETON && resolved !== Scope.TRANSIENT) {
    throw new InvalidProviderError(`Unknown scope "${String(scope)}" on ${owner}.`);
  }
  return resolved;
}

interface DescribedModule {
  metatype: Type;
  dynamicSource?: DynamicModule;
  imports: ModuleImport[];
  providers: Provider[];
  exports: ModuleExport[];
  global: boolean;
}

function describeModule(source: Type | DynamicModule): DescribedModule {
  if (isType(source)) {
    const metadata = Reflect.getOwnMetadata(MODULE_METADATA, source) as ModuleMetadata | undefined;
    if (!metadata) {
      throw new InvalidModuleError(`${source.name || "AnonymousClass"} is missing @Module().`);
    }
    return {
      metatype: source,
      imports: metadata.imports ?? [],
      providers: metadata.providers ?? [],
      exports: metadata.exports ?? [],
      global: metadata.global === true || Reflect.getOwnMetadata(GLOBAL_METADATA, source) === true,
    };
  }

  const metadata = (Reflect.getOwnMetadata(MODULE_METADATA, source.module) as ModuleMetadata | undefined) ?? {};
  return {
    metatype: source.module,
    dynamicSource: source,
    imports: [...(metadata.imports ?? []), ...(source.imports ?? [])],
    providers: [...(metadata.providers ?? []), ...(source.providers ?? [])],
    exports: [...(metadata.exports ?? []), ...(source.exports ?? [])],
    global:
      source.global === true ||
      metadata.global === true ||
      Reflect.getOwnMetadata(GLOBAL_METADATA, source.module) === true,
  };
}

function hasModuleMetadata(ctor: Type): boolean {
  return Reflect.getOwnMetadata(MODULE_METADATA, ctor) !== undefined;
}

async function unwrapModule(input: unknown): Promise<Type | DynamicModule> {
  let current = input;
  for (let hop = 0; hop < 8; hop++) {
    if (isPromise(current)) {
      current = await current;
      continue;
    }
    if (isForwardReference(current)) {
      current = current.forwardRef();
      continue;
    }
    break;
  }
  if (isType(current) || isDynamicModule(current)) return current;
  throw new InvalidModuleError(
    `A module import must be a class, a dynamic module, forwardRef(), or a Promise. Received ${describeReceived(current)}.`,
  );
}

function unwrapSync(input: unknown): unknown {
  let current = input;
  for (let hop = 0; hop < 8; hop++) {
    if (!isForwardReference(current)) return current;
    current = current.forwardRef();
  }
  return current;
}

function sourceId(source: object): string {
  const existing = sourceIds.get(source);
  if (existing) return existing;
  const id = String(++nextSourceId);
  sourceIds.set(source, id);
  return id;
}

function assertToken(token: unknown, context: string): asserts token is InjectionToken {
  const type = typeof token;
  if (type !== "string" && type !== "symbol" && type !== "function") {
    throw new InvalidProviderError(
      `Injection token (${context}) must be a class, string, or symbol. Received ${describeReceived(token)}.`,
    );
  }
}

function describeReceived(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  return typeof value;
}

function pushUnique(target: ModuleRecord[], records: ModuleRecord[]): void {
  for (const record of records) {
    if (!target.includes(record)) target.push(record);
  }
}
