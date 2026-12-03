/**
 * A concrete class constructor.
 */
export interface Type<T = any> extends Function {
  new (...args: any[]): T;
}

/**
 * An abstract class constructor. Valid as an injection token, not as `useClass`.
 */
export type AbstractType<T = any> = abstract new (...args: any[]) => T;

/**
 * A value the container can look up: a class, a string, or a symbol.
 * Interfaces cannot be tokens; they do not exist at runtime.
 */
export type InjectionToken<T = any> = string | symbol | Type<T> | AbstractType<T>;

export const Scope = {
  /** One instance per module that registers the provider. */
  SINGLETON: "singleton",
  /** A new instance on every lookup. */
  TRANSIENT: "transient",
} as const;

export type Scope = (typeof Scope)[keyof typeof Scope];

export interface ResolveOptions {
  /**
   * Return `undefined` when the token is not visible, instead of throwing.
   */
  optional?: boolean;
}

/**
 * Defers reading a token until the container resolves it.
 * Use it when two classes construct each other, and for module import cycles.
 *
 * In a constructor, prefer an interface as the parameter type when the two
 * classes live in the same file. TypeScript evaluates a class type while the
 * class statement runs, which throws if the other class is not initialized yet.
 * `forwardRef(() => OtherClass)` is only called later, at resolution.
 */
export interface ForwardReference<T> {
  readonly forwardRef: () => T;
}

export function forwardRef<T>(forward: () => T): ForwardReference<T> {
  return { forwardRef: forward };
}

/**
 * Marks a factory dependency as optional. Constructor parameters use `@Optional()` instead.
 */
export interface OptionalToken<T = any> {
  readonly optional: InjectionToken<T> | ForwardReference<InjectionToken<T>>;
}

export function optional<T>(
  token: InjectionToken<T> | ForwardReference<InjectionToken<T>>,
): OptionalToken<T> {
  return { optional: token };
}

export function createToken<T>(description: string): InjectionToken<T> {
  return Symbol(description);
}

export function isForwardReference<T>(value: unknown): value is ForwardReference<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ForwardReference<T>).forwardRef === "function" &&
    Object.keys(value).length === 1
  );
}

export function isOptionalToken<T>(value: unknown): value is OptionalToken<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "optional" in value &&
    Object.keys(value).length === 1
  );
}

export interface ClassProvider<T = any> {
  provide: InjectionToken<T>;
  useClass: Type<T>;
  scope?: Scope;
}

export interface ValueProvider<T = any> {
  provide: InjectionToken<T>;
  useValue: T;
}

export interface FactoryProvider<T = any> {
  provide: InjectionToken<T>;
  useFactory: (...args: any[]) => T | Promise<T>;
  inject?: Array<InjectionToken | ForwardReference<InjectionToken> | OptionalToken>;
  scope?: Scope;
}

export interface ExistingProvider<T = any> {
  provide: InjectionToken<T>;
  useExisting: InjectionToken<T> | ForwardReference<InjectionToken<T>>;
}

export type Provider<T = any> =
  | Type<T>
  | ClassProvider<T>
  | ValueProvider<T>
  | FactoryProvider<T>
  | ExistingProvider<T>;

export type ModuleImport =
  | Type
  | DynamicModule
  | Promise<DynamicModule>
  | ForwardReference<Type | DynamicModule | Promise<DynamicModule>>;

export type ModuleExport =
  | InjectionToken
  | Type
  | DynamicModule
  | ForwardReference<Type | DynamicModule | InjectionToken>;

export interface ModuleMetadata {
  imports?: ModuleImport[];
  providers?: Provider[];
  exports?: ModuleExport[];
  global?: boolean;
}

export interface DynamicModule extends ModuleMetadata {
  module: Type;
}

export interface OnModuleInit {
  onModuleInit(): void | Promise<void>;
}

export interface OnModuleDestroy {
  onModuleDestroy(): void | Promise<void>;
}

export function isDynamicModule(value: unknown): value is DynamicModule {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as DynamicModule).module === "function"
  );
}

export function isType(value: unknown): value is Type {
  return typeof value === "function";
}

export function isPromise(value: unknown): value is Promise<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Promise<unknown>).then === "function"
  );
}

const PROVIDER_KINDS = ["useClass", "useValue", "useFactory", "useExisting"] as const;

export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export function providerKind(value: object): ProviderKind | undefined {
  const present = PROVIDER_KINDS.filter((kind) => kind in value);
  if (present.length !== 1) return undefined;
  return present[0];
}

export function tokenName(token: unknown): string {
  if (typeof token === "function") {
    return token.name || "AnonymousClass";
  }
  if (typeof token === "symbol") {
    return token.description ? `Symbol(${token.description})` : token.toString();
  }
  if (typeof token === "string") return token;
  return String(token);
}
