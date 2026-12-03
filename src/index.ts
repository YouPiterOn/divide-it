import "reflect-metadata";

export { Context, createContext } from "./context.js";
export { Global, Inject, Injectable, Module, Optional, type InjectableOptions } from "./decorators.js";
export {
  AmbiguousDependencyError,
  CircularDependencyError,
  IntegrityError,
  InvalidModuleError,
  InvalidProviderError,
  MissingDecoratorMetadataError,
  UnknownDependencyError,
  UnknownExportError,
  UnresolvedTypeError,
} from "./errors.js";
export { ModuleRef } from "./module-ref.js";
export {
  Scope,
  createToken,
  forwardRef,
  optional,
  type AbstractType,
  type ClassProvider,
  type DynamicModule,
  type ExistingProvider,
  type FactoryProvider,
  type ForwardReference,
  type InjectionToken,
  type ModuleExport,
  type ModuleImport,
  type ModuleMetadata,
  type OnModuleDestroy,
  type OnModuleInit,
  type OptionalToken,
  type Provider,
  type ResolveOptions,
  type Type,
  type ValueProvider,
} from "./types.js";
