import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Injectable, Module, createContext } from "../src/index.js";

describe("lifecycle", () => {
  it("runs onModuleInit after every singleton constructor, then destroys in reverse", async () => {
    const events: string[] = [];

    @Injectable()
    class A {
      constructor() {
        events.push("ctor-a");
      }
      onModuleInit(): void {
        events.push("init-a");
      }
      onModuleDestroy(): void {
        events.push("destroy-a");
      }
    }

    @Injectable()
    class B {
      constructor() {
        events.push("ctor-b");
      }
      onModuleInit(): void {
        events.push("init-b");
      }
      onModuleDestroy(): void {
        events.push("destroy-b");
      }
    }

    @Module({ providers: [A, B] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.deepEqual(events, ["ctor-a", "ctor-b", "init-a", "init-b"]);
    await app.close();
    assert.deepEqual(events, ["ctor-a", "ctor-b", "init-a", "init-b", "destroy-b", "destroy-a"]);
    await app.close();
    assert.equal(events.length, 6);
  });

  it("awaits async init hooks", async () => {
    @Injectable()
    class Boot {
      ready = false;
      async onModuleInit(): Promise<void> {
        await Promise.resolve();
        this.ready = true;
      }
    }

    @Module({ providers: [Boot] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Boot).ready, true);
  });

  it("can use constructed dependencies from onModuleInit", async () => {
    @Injectable()
    class Clock {
      ready = true;
    }

    @Injectable()
    class Service {
      seen = false;
      constructor(readonly clock: Clock) {}
      onModuleInit(): void {
        this.seen = this.clock.ready;
      }
    }

    @Module({ providers: [Clock, Service] })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(Service).seen, true);
  });

  it("destroys hooks that already finished when a later hook throws", async () => {
    const events: string[] = [];

    @Injectable()
    class A {
      onModuleInit(): void {
        events.push("init-a");
      }
      onModuleDestroy(): void {
        events.push("destroy-a");
      }
    }

    @Injectable()
    class B {
      onModuleInit(): void {
        throw new Error("boom");
      }
    }

    @Module({ providers: [A, B] })
    class AppModule {}

    await assert.rejects(createContext(AppModule), /boom/);
    assert.deepEqual(events, ["init-a", "destroy-a"]);
  });

  it("runs hooks on a useFactory result", async () => {
    const events: string[] = [];
    const TOKEN = "factory-service";

    @Module({
      providers: [
        {
          provide: TOKEN,
          useFactory: () => ({
            onModuleInit(): void {
              events.push("init");
            },
            onModuleDestroy(): void {
              events.push("destroy");
            },
          }),
        },
      ],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.deepEqual(events, ["init"]);
    await app.close();
    assert.deepEqual(events, ["init", "destroy"]);
  });
});
