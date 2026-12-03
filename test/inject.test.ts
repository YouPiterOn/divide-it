import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Inject,
  Injectable,
  MissingDecoratorMetadataError,
  Module,
  Optional,
  UnresolvedTypeError,
  createContext,
  createToken,
} from "../src/index.js";

describe("constructor injection", () => {
  it("injects concrete classes from the class decorator alone", async () => {
    @Injectable()
    class Clock {
      now(): string {
        return "now";
      }
    }

    @Injectable()
    class InvoiceService {
      constructor(readonly clock: Clock) {}
    }

    @Module({ providers: [Clock, InvoiceService] })
    class AppModule {}

    const app = await createContext(AppModule);
    const invoices = app.get(InvoiceService);
    assert.equal(invoices.clock.now(), "now");
    assert.ok(invoices.clock instanceof Clock);
    assert.equal(app.get(InvoiceService), invoices);
  });

  it("binds an abstract class token emitted on the constructor", async () => {
    abstract class Clock {
      abstract now(): string;
    }

    @Injectable()
    class SystemClock extends Clock {
      now(): string {
        return "system";
      }
    }

    @Injectable()
    class Service {
      constructor(readonly clock: Clock) {}
    }

    @Module({
      providers: [SystemClock, { provide: Clock, useExisting: SystemClock }, Service],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    const service = app.get(Service);
    assert.equal(service.clock.now(), "system");
    assert.equal(service.clock, app.get(SystemClock));
  });

  it("rejects an interface because the emitted type is Object", async () => {
    interface Clock {
      now(): string;
    }

    @Injectable()
    class Service {
      constructor(readonly clock: Clock) {}
    }

    @Module({ providers: [Service] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), UnresolvedTypeError);
  });

  it("rejects a primitive parameter type", async () => {
    @Injectable()
    class Named {
      constructor(readonly name: string) {}
    }

    @Module({ providers: [Named] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), (error: unknown) => {
      assert.ok(error instanceof UnresolvedTypeError);
      assert.match(error.message, /parameter \[0\] of Named/);
      assert.match(error.message, /String/);
      return true;
    });
  });

  it("injects a symbol token with @Inject", async () => {
    interface Clock {
      now(): string;
    }
    const CLOCK = createToken<Clock>("clock");

    @Injectable()
    class SystemClock implements Clock {
      now(): string {
        return "ticked";
      }
    }

    @Injectable()
    class Service {
      constructor(@Inject(CLOCK) readonly clock: Clock) {}
    }

    @Module({
      providers: [{ provide: CLOCK, useClass: SystemClock }, Service],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Service).clock.now(), "ticked");
  });

  it("injects undefined for an optional token and the value when it exists", async () => {
    const CLOCK = createToken<string>("clock");

    @Injectable()
    class Service {
      constructor(@Optional() @Inject(CLOCK) readonly clock: string | undefined) {}
    }

    @Module({ providers: [Service] })
    class WithoutClock {}

    @Module({
      providers: [Service, { provide: CLOCK, useValue: "present" }],
    })
    class WithClock {}

    const missing = await createContext(WithoutClock);
    assert.equal(missing.get(Service).clock, undefined);
    const present = await createContext(WithClock);
    assert.equal(present.get(Service).clock, "present");
  });

  it("requires @Inject even when an erased type is optional", async () => {
    interface Clock {
      now(): string;
    }

    @Injectable()
    class Service {
      constructor(@Optional() readonly clock?: Clock) {}
    }

    @Module({ providers: [Service] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), UnresolvedTypeError);
  });

  it("accepts @Inject without @Injectable", async () => {
    const TOKEN = createToken<number>("n");

    class Service {
      constructor(@Inject(TOKEN) readonly value: number) {}
    }

    @Module({
      providers: [Service, { provide: TOKEN, useValue: 7 }],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Service).value, 7);
  });

  it("rejects a class with constructor parameters and no metadata", async () => {
    class Repo {}
    class Service {
      constructor(readonly repo: Repo) {}
    }

    @Module({ providers: [Repo, Service] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), MissingDecoratorMetadataError);
  });

  it("uses the parent constructor when the subclass does not declare one", async () => {
    @Injectable()
    class Repo {
      id = "repo";
    }

    @Injectable()
    class Base {
      constructor(readonly repo: Repo) {}
    }

    @Injectable()
    class Child extends Base {}

    @Module({ providers: [Repo, Child] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Child).repo.id, "repo");
    assert.equal(app.get(Child) instanceof Child, true);
    assert.equal(app.get(Child) instanceof Base, true);
  });

  it("uses the subclass constructor when it declares one", async () => {
    @Injectable()
    class Repo {}

    const LABEL = createToken<string>("label");

    @Injectable()
    class Base {
      constructor(readonly repo: Repo) {}
    }

    @Injectable()
    class Child extends Base {
      constructor(
        repo: Repo,
        @Inject(LABEL) readonly label: string,
      ) {
        super(repo);
      }
    }

    @Module({
      providers: [Repo, Child, { provide: LABEL, useValue: "child" }],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    const child = app.get(Child);
    assert.ok(child.repo instanceof Repo);
    assert.equal(child.label, "child");
  });
});
