import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AmbiguousDependencyError,
  Global,
  Injectable,
  InvalidModuleError,
  InvalidProviderError,
  Module,
  ModuleRef,
  UnknownDependencyError,
  UnknownExportError,
  createContext,
  createToken,
  type DynamicModule,
} from "../src/index.js";

describe("modules", () => {
  it("shares an exported provider and hides a private one", async () => {
    @Injectable()
    class PublicApi {
      id = "public";
    }

    @Injectable()
    class Secret {
      id = "secret";
    }

    @Injectable()
    class Consumer {
      constructor(readonly api: PublicApi) {}
    }

    @Module({
      providers: [PublicApi, Secret],
      exports: [PublicApi],
    })
    class FeatureModule {}

    @Module({
      imports: [FeatureModule],
      providers: [Consumer],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Consumer).api.id, "public");
    assert.throws(() => app.get(Secret), UnknownDependencyError);
    assert.equal(app.get(Secret, { optional: true }), undefined);
  });

  it("creates one instance when the same module is imported twice", async () => {
    @Injectable()
    class Clock {
      ticks = 0;
    }

    @Injectable()
    class Left {
      constructor(readonly clock: Clock) {}
    }

    @Injectable()
    class Right {
      constructor(readonly clock: Clock) {}
    }

    @Module({
      providers: [Clock],
      exports: [Clock],
    })
    class CoreModule {}

    @Module({
      imports: [CoreModule],
      providers: [Left],
      exports: [Left],
    })
    class LeftModule {}

    @Module({
      imports: [CoreModule],
      providers: [Right],
      exports: [Right],
    })
    class RightModule {}

    @Module({ imports: [LeftModule, RightModule] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Left).clock, app.get(Right).clock);
  });

  it("creates separate instances when each module provides the class", async () => {
    @Injectable()
    class Clock {}

    @Injectable()
    class Left {
      constructor(readonly clock: Clock) {}
    }

    @Injectable()
    class Right {
      constructor(readonly clock: Clock) {}
    }

    @Module({
      providers: [Clock, Left],
      exports: [Left],
    })
    class LeftModule {}

    @Module({
      providers: [Clock, Right],
      exports: [Right],
    })
    class RightModule {}

    @Module({ imports: [LeftModule, RightModule] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.notEqual(app.get(Left).clock, app.get(Right).clock);
  });

  it("sees a global export without importing that module directly", async () => {
    @Injectable()
    class Config {
      value = "global";
    }

    @Injectable()
    class Service {
      constructor(readonly config: Config) {}
    }

    @Global()
    @Module({
      providers: [Config],
      exports: [Config],
    })
    class GlobalModule {}

    @Module({
      providers: [Service],
      exports: [Service],
    })
    class FeatureModule {}

    @Module({ imports: [GlobalModule, FeatureModule] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Service).config.value, "global");
  });

  it("does not see a provider a global module forgot to export", async () => {
    @Injectable()
    class Hidden {}

    @Injectable()
    class Service {
      constructor(readonly hidden: Hidden) {}
    }

    @Global()
    @Module({ providers: [Hidden] })
    class GlobalModule {}

    @Module({ providers: [Service] })
    class FeatureModule {}

    @Module({ imports: [GlobalModule, FeatureModule] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), UnknownDependencyError);
  });

  it("re-exports a module and a single imported token", async () => {
    @Injectable()
    class Inner {}

    @Injectable()
    class AlsoInner {}

    @Module({
      providers: [Inner, AlsoInner],
      exports: [Inner, AlsoInner],
    })
    class InnerModule {}

    @Module({
      imports: [InnerModule],
      exports: [InnerModule],
    })
    class ReexportModule {}

    @Module({
      imports: [InnerModule],
      exports: [AlsoInner],
    })
    class TokenExportModule {}

    @Injectable()
    class FromModule {
      constructor(readonly inner: Inner) {}
    }

    @Injectable()
    class FromToken {
      constructor(readonly inner: AlsoInner) {}
    }

    @Module({
      imports: [ReexportModule, TokenExportModule],
      providers: [FromModule, FromToken],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.ok(app.get(FromModule).inner instanceof Inner);
    assert.ok(app.get(FromToken).inner instanceof AlsoInner);
  });

  it("reports an ambiguous export", async () => {
    @Injectable()
    class Clock {}

    @Injectable()
    class Service {
      constructor(readonly clock: Clock) {}
    }

    @Module({ providers: [Clock], exports: [Clock] })
    class LeftModule {}

    @Module({ providers: [Clock], exports: [Clock] })
    class RightModule {}

    @Module({
      imports: [LeftModule, RightModule],
      providers: [Service],
    })
    class AppModule {}

    await assert.rejects(createContext(AppModule), AmbiguousDependencyError);
  });

  it("rejects a duplicate provider, an unknown export, and a class without @Module", async () => {
    @Injectable()
    class Clock {}

    @Module({ providers: [Clock, Clock] })
    class DuplicateModule {}

    await assert.rejects(createContext(DuplicateModule), InvalidProviderError);

    @Module({ exports: [Clock] })
    class ExportModule {}

    await assert.rejects(createContext(ExportModule), UnknownExportError);

    class Plain {}
    await assert.rejects(createContext(Plain), InvalidModuleError);
  });

  it("lets ModuleRef read a private provider the root cannot see", async () => {
    const SECRET = createToken<string>("secret");

    @Injectable()
    class Vault {
      constructor(private readonly ref: ModuleRef) {}

      read(): string {
        return this.ref.get(SECRET);
      }
    }

    @Module({
      providers: [Vault, { provide: SECRET, useValue: "hidden" }],
      exports: [Vault],
    })
    class SecretModule {}

    @Module({ imports: [SecretModule] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Vault).read(), "hidden");
    assert.throws(() => app.get(SECRET), UnknownDependencyError);
  });

  it("gives each dynamic module its own values and shares one object imported twice", async () => {
    const VALUE = createToken<string>("value");

    @Injectable()
    class Reader {
      constructor(readonly ref: ModuleRef) {}
      read(): string {
        return this.ref.get(VALUE);
      }
    }

    @Module({})
    class ConfigModule {
      static forRoot(value: string): DynamicModule {
        return {
          module: ConfigModule,
          providers: [{ provide: VALUE, useValue: value }, Reader],
          exports: [Reader],
        };
      }
    }

    @Injectable()
    class LeftReader {
      constructor(readonly reader: Reader) {}
    }

    @Injectable()
    class RightReader {
      constructor(readonly reader: Reader) {}
    }

    @Module({
      imports: [ConfigModule.forRoot("one")],
      providers: [LeftReader],
      exports: [LeftReader],
    })
    class OneModule {}

    @Module({
      imports: [ConfigModule.forRoot("two")],
      providers: [RightReader],
      exports: [RightReader],
    })
    class TwoModule {}

    @Module({ imports: [OneModule, TwoModule] })
    class SeparateModule {}

    const separate = await createContext(SeparateModule);
    assert.equal(separate.get(LeftReader).reader.read(), "one");
    assert.equal(separate.get(RightReader).reader.read(), "two");

    const shared = ConfigModule.forRoot("same");

    @Injectable()
    class Left {
      constructor(readonly reader: Reader) {}
    }

    @Injectable()
    class Right {
      constructor(readonly reader: Reader) {}
    }

    @Module({
      imports: [shared],
      providers: [Left],
      exports: [Left],
    })
    class LeftModule {}

    @Module({
      imports: [shared],
      providers: [Right],
      exports: [Right],
    })
    class RightModule {}

    @Module({ imports: [LeftModule, RightModule] })
    class SharedModule {}

    const app = await createContext(SharedModule);
    assert.equal(app.get(Left).reader, app.get(Right).reader);
    assert.equal(app.get(Left).reader.read(), "same");
  });

  it("accepts a dynamic module promise", async () => {
    const VALUE = createToken<string>("value");

    @Injectable()
    class Service {
      constructor(readonly ref: ModuleRef) {}
    }

    @Module({})
    class ConfigModule {
      static forRoot(value: string): DynamicModule {
        return {
          module: ConfigModule,
          global: true,
          providers: [{ provide: VALUE, useValue: value }],
          exports: [VALUE],
        };
      }
    }

    @Module({
      imports: [Promise.resolve(ConfigModule.forRoot("async"))],
      providers: [Service],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Service).ref.get(VALUE), "async");
    assert.equal(app.get(VALUE), "async");
  });
});
