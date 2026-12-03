# divide-it

Modules and dependency injection for TypeScript. A class decorator is enough to inject concrete classes. There is no compiler plugin.

```typescript
import { Injectable, Module, createContext } from "divide-it";

@Injectable()
class Clock {
  now(): Date {
    return new Date();
  }
}

@Injectable()
class InvoiceService {
  constructor(private readonly clock: Clock) {}

  label(): string {
    return this.clock.now().toISOString();
  }
}

@Module({
  providers: [Clock, InvoiceService],
  exports: [InvoiceService],
})
class BillingModule {}

@Module({ imports: [BillingModule] })
class AppModule {}

const app = await createContext(AppModule);
const invoices = app.get(InvoiceService);
```

## Compiler flags

Constructor types are emitted by TypeScript itself. Set this in the project that **uses** the decorators:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

`emitDecoratorMetadata` keeps the runtime class of each constructor parameter (`design:paramtypes`). The container reads that list. Interfaces, type aliases, and `import type` are erased; pass those with `@Inject(token)`.

Standard ECMAScript decorators do not emit parameter types. This library uses TypeScript's legacy decorator emit.

## Tokens that are not classes

```typescript
import { Inject, Injectable, createToken } from "divide-it";

interface Clock {
  now(): Date;
}

const CLOCK = createToken<Clock>("clock");

@Injectable()
class InvoiceService {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}
}
```

Register the token with a provider object:

```typescript
providers: [{ provide: CLOCK, useClass: SystemClock }]
```

`useValue`, `useFactory`, `useExisting`, `@Optional()`, `Scope.TRANSIENT`, `@Global()`, and `forwardRef()` are supported. `ModuleRef` is available in every module and can see that module's private providers.

## Module boundaries

A provider is visible in the module that registers it. Another module can inject it only when the declaring module exports it and the consumer's module imports that module (directly, or through a re-exported module). The same module class is one set of singleton instances, no matter how many times it is imported. Each dynamic module object has its own instances.

```typescript
@Module({})
class ConfigModule {
  static forRoot(value: string): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: CONFIG, useValue: value }],
      exports: [CONFIG],
    };
  }
}
```

Call `app.close()` to run `onModuleDestroy` on singletons, in reverse creation order. `onModuleInit` runs after every singleton has been constructed.
