import "reflect-metadata";
import { IntegrityError } from "./errors.js";
import { Scope, type InjectionToken, type ModuleMetadata, type Type } from "./types.js";

export const MODULE_METADATA = Symbol("integrity:module");
export const SCOPE_METADATA = Symbol("integrity:scope");
export const GLOBAL_METADATA = Symbol("integrity:global");
export const PARAM_TOKENS = Symbol("integrity:paramtokens");
export const OPTIONAL_FLAGS = Symbol("integrity:optional");

export interface InjectableOptions {
  scope?: Scope;
}

/**
 * Marks a class as constructable by the container.
 *
 * A decorated class is enough for constructor injection of concrete classes.
 * Compile with `experimentalDecorators` and `emitDecoratorMetadata`. TypeScript
 * then stores constructor parameter types on `design:paramtypes`, and the
 * container reads them when the class is created.
 *
 * Use `@Inject()` for interfaces, type aliases, and string or symbol tokens.
 * Those types are erased and are not present in `design:paramtypes`.
 */
export function Injectable(options: InjectableOptions = {}): ClassDecorator {
  return (target) => {
    if (options.scope !== undefined && options.scope !== Scope.SINGLETON && options.scope !== Scope.TRANSIENT) {
      throw new IntegrityError(`Unknown scope "${String(options.scope)}" on ${target.name}.`);
    }
    if (options.scope !== undefined) {
      Reflect.defineMetadata(SCOPE_METADATA, options.scope, target);
    }
  };
}

/**
 * Declares a module's imports, providers, and exports.
 * The same module class imported from several places is one set of instances.
 * A dynamic module object is its own set of instances.
 */
export function Module(metadata: ModuleMetadata = {}): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(MODULE_METADATA, metadata, target);
  };
}

/**
 * Exports of a global module are visible to every module in the graph.
 * The global module still has to be imported once, usually by the root module.
 */
export function Global(): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(GLOBAL_METADATA, true, target);
  };
}

/**
 * Sets the token for one constructor parameter.
 * Overrides the type emitted by `emitDecoratorMetadata` at this index.
 */
export function Inject(token: InjectionToken | { forwardRef: () => InjectionToken }): ParameterDecorator {
  return (target, _propertyKey, index) => {
    writeParam(PARAM_TOKENS, target, index, token);
  };
}

/**
 * If the token cannot be resolved, inject `undefined` instead of throwing.
 */
export function Optional(): ParameterDecorator {
  return (target, _propertyKey, index) => {
    writeParam(OPTIONAL_FLAGS, target, index, true);
  };
}

function writeParam(key: symbol, target: object, index: number, value: unknown): void {
  const host = metadataHost(target);
  const existing = Reflect.getOwnMetadata(key, host);
  const next = Array.isArray(existing) ? existing.slice() : [];
  next[index] = value;
  Reflect.defineMetadata(key, next, host);
}

function metadataHost(target: object): object {
  if (typeof target === "function") return target;
  const ctor = (target as { constructor?: unknown }).constructor;
  return typeof ctor === "function" ? ctor : target;
}

export function readScope(ctor: Type): Scope | undefined {
  const scope = Reflect.getOwnMetadata(SCOPE_METADATA, ctor) as Scope | undefined;
  return scope;
}
