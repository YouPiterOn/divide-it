import { Injector } from "./injector.js";
import { scan, type ModuleRecord } from "./scanner.js";
import type { InjectionToken, ModuleImport, ResolveOptions } from "./types.js";

/**
 * A finished module graph. `get` returns instances visible to the root module:
 * its own providers, exports of imported modules, and exports of global modules.
 */
export class Context {
  private constructor(
    private readonly injector: Injector,
    private readonly root: ModuleRecord,
  ) {}

  /**
   * Build the module graph, create singleton providers, and run `onModuleInit`.
   *
   * Constructor injection of concrete classes requires `experimentalDecorators`
   * and `emitDecoratorMetadata`. No compiler plugin is required.
   */
  static async create(root: ModuleImport): Promise<Context> {
    const graph = await scan(root);
    const injector = new Injector(graph);
    await injector.initialize();
    return new Context(injector, graph.root);
  }

  get<T>(token: InjectionToken<T>): T;
  get<T>(token: InjectionToken<T>, options: ResolveOptions & { optional: true }): T | undefined;
  get<T>(token: InjectionToken<T>, options: ResolveOptions & { optional?: false }): T;
  get<T>(token: InjectionToken<T>, options?: ResolveOptions): T | undefined {
    return this.injector.get(this.root, token, options);
  }

  /**
   * Same lookup as `get`, but it awaits asynchronous factories.
   * After `createContext`, singleton factories are already cached, so `get` returns them.
   * Use `resolve` for a transient provider whose factory returns a promise.
   */
  resolve<T>(token: InjectionToken<T>): Promise<T>;
  resolve<T>(token: InjectionToken<T>, options: ResolveOptions & { optional: true }): Promise<T | undefined>;
  resolve<T>(token: InjectionToken<T>, options: ResolveOptions & { optional?: false }): Promise<T>;
  resolve<T>(token: InjectionToken<T>, options?: ResolveOptions): Promise<T | undefined> {
    return this.injector.resolve(this.root, token, options);
  }

  /** Run `onModuleDestroy` on singleton instances, in reverse creation order. */
  close(): Promise<void> {
    return this.injector.close();
  }
}

export function createContext(root: ModuleImport): Promise<Context> {
  return Context.create(root);
}
