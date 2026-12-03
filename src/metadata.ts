import { OPTIONAL_FLAGS, PARAM_TOKENS } from "./decorators.js";
import { MissingDecoratorMetadataError } from "./errors.js";
import { isForwardReference, isOptionalToken, type Type } from "./types.js";

export interface DependencySpec {
  index: number;
  optional: boolean;
  forward: boolean;
  ownerName: string;
  load: () => unknown;
}

const ERASED_TYPES: ReadonlySet<unknown> = new Set([Object, String, Number, Boolean, Array, Function, Symbol, BigInt]);

export function isErasedType(token: unknown): boolean {
  return token === undefined || token === null || ERASED_TYPES.has(token);
}

export function readConstructorDependencies(ctor: Type): DependencySpec[] {
  const owner = findMetadataOwner(ctor);
  if (!owner) {
    if (constructorArity(ctor) > 0) {
      throw new MissingDecoratorMetadataError(ctor.name || "AnonymousClass");
    }
    return [];
  }

  const explicit = ownList(PARAM_TOKENS, owner);
  const optionalFlags = ownList(OPTIONAL_FLAGS, owner);
  const emitted = ownList("design:paramtypes", owner);
  const count = Math.max(explicit.length, emitted.length);
  const ownerName = owner.name || ctor.name || "AnonymousClass";
  const dependencies: DependencySpec[] = [];

  for (let index = 0; index < count; index++) {
    const declared = explicit[index];
    const optional = optionalFlags[index] === true;
    if (declared !== undefined) {
      dependencies.push(fromDeclared(declared, index, optional, ownerName));
    } else {
      const emittedType = emitted[index];
      dependencies.push({
        index,
        optional,
        forward: false,
        ownerName,
        load: () => emittedType,
      });
    }
  }

  return dependencies;
}

export function readFactoryDependencies(items: readonly unknown[] | undefined, ownerName: string): DependencySpec[] {
  if (!items) return [];
  return items.map((item, index) => {
    if (isOptionalToken(item)) {
      return fromDeclared(item.optional, index, true, ownerName);
    }
    return fromDeclared(item, index, false, ownerName);
  });
}

function fromDeclared(declared: unknown, index: number, optional: boolean, ownerName: string): DependencySpec {
  if (isForwardReference(declared)) {
    const load = declared.forwardRef;
    return { index, optional, forward: true, ownerName, load };
  }
  return { index, optional, forward: false, ownerName, load: () => declared };
}

function findMetadataOwner(ctor: Type): Function | undefined {
  let current: unknown = ctor;
  while (typeof current === "function" && current !== Function.prototype) {
    const emitted = Reflect.getOwnMetadata("design:paramtypes", current);
    const explicit = Reflect.getOwnMetadata(PARAM_TOKENS, current);
    if (emitted !== undefined || explicit !== undefined) return current;
    current = Object.getPrototypeOf(current);
  }
  return undefined;
}

function constructorArity(ctor: Function): number {
  let arity = 0;
  let current: unknown = ctor;
  while (typeof current === "function" && current !== Function.prototype) {
    arity = Math.max(arity, current.length);
    current = Object.getPrototypeOf(current);
  }
  return arity;
}

function ownList(key: symbol | string, owner: Function): unknown[] {
  const value = Reflect.getOwnMetadata(key, owner);
  return Array.isArray(value) ? value : [];
}
