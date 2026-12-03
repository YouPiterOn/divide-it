import type { ModuleRecord } from "./scanner.js";
import type { InjectionToken, ResolveOptions } from "./types.js";

export interface ModuleResolver {
  get<T>(module: ModuleRecord, token: InjectionToken<T>, options?: ResolveOptions): T | undefined;
  resolve<T>(
    module: ModuleRecord,
    token: InjectionToken<T>,
    options?: ResolveOptions,
  ): Promise<T | undefined>;
}

/**
 * Looks up tokens from the module that injected it.
 * A private provider is visible here even when the root context cannot see it.
 */
export class ModuleRef {
  constructor(
    private readonly module: ModuleRecord,
    private readonly resolver: ModuleResolver,
  ) {}

  get<T>(token: InjectionToken<T>): T;
  get<T>(token: InjectionToken<T>, options: ResolveOptions & { optional: true }): T | undefined;
  get<T>(token: InjectionToken<T>, options: ResolveOptions & { optional?: false }): T;
  get<T>(token: InjectionToken<T>, options?: ResolveOptions): T | undefined {
    return this.resolver.get(this.module, token, options);
  }

  resolve<T>(token: InjectionToken<T>): Promise<T>;
  resolve<T>(token: InjectionToken<T>, options: ResolveOptions & { optional: true }): Promise<T | undefined>;
  resolve<T>(token: InjectionToken<T>, options: ResolveOptions & { optional?: false }): Promise<T>;
  resolve<T>(token: InjectionToken<T>, options?: ResolveOptions): Promise<T | undefined> {
    return this.resolver.resolve(this.module, token, options);
  }
}
