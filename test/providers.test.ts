import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Inject,
  Injectable,
  IntegrityError,
  Module,
  Scope,
  UnknownDependencyError,
  createContext,
  createToken,
  forwardRef,
  optional,
} from "../src/index.js";

describe("providers", () => {
  it("supports useValue, including undefined", async () => {
    const CONFIG = createToken<{ id: number } | undefined>("config");
    const config = { id: 1 };

    @Injectable()
    class Reader {
      constructor(@Inject(CONFIG) readonly config: { id: number } | undefined) {}
    }

    @Module({
      providers: [Reader, { provide: CONFIG, useValue: config }],
    })
    class PresentModule {}

    const present = await createContext(PresentModule);
    assert.equal(present.get(Reader).config, config);

    @Module({
      providers: [Reader, { provide: CONFIG, useValue: undefined }],
    })
    class EmptyModule {}

    const empty = await createContext(EmptyModule);
    assert.equal(empty.get(Reader).config, undefined);
  });

  it("calls useFactory with inject tokens and optional dependencies", async () => {
    const PREFIX = createToken<string>("prefix");
    const SUFFIX = createToken<string>("suffix");
    const LABEL = createToken<string>("label");

    @Module({
      providers: [
        { provide: PREFIX, useValue: "in" },
        {
          provide: LABEL,
          useFactory: (prefix: string, suffix?: string) => `${prefix}-${suffix ?? "none"}`,
          inject: [PREFIX, optional(SUFFIX)],
        },
      ],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(LABEL), "in-none");
  });

  it("aliases a provider with useExisting", async () => {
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
    assert.equal(app.get(Service).clock, app.get(SystemClock));
  });

  it("fails when an alias points at a missing token", async () => {
    const ALIAS = createToken<string>("alias");
    const MISSING = createToken<string>("missing");

    @Injectable()
    class Service {
      constructor(@Inject(ALIAS) readonly value: string) {}
    }

    @Module({
      providers: [Service, { provide: ALIAS, useExisting: MISSING }],
    })
    class AppModule {}

    await assert.rejects(createContext(AppModule), UnknownDependencyError);
  });

  it("makes a transient class with a shared singleton dependency", async () => {
    @Injectable()
    class Clock {
      id = "clock";
    }

    @Injectable({ scope: Scope.TRANSIENT })
    class Job {
      constructor(readonly clock: Clock) {}
    }

    @Module({ providers: [Clock, Job] })
    class AppModule {}

    const app = await createContext(AppModule);
    const first = app.get(Job);
    const second = app.get(Job);
    assert.notEqual(first, second);
    assert.equal(first.clock, second.clock);
  });

  it("caches an async singleton for get() and requires resolve() for an async transient", async () => {
    const BOOT = createToken<string>("boot");
    const JOB = createToken<string>("job");

    @Module({
      providers: [
        { provide: BOOT, useFactory: async () => "ready" },
        { provide: JOB, scope: Scope.TRANSIENT, useFactory: async () => "done" },
      ],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(BOOT), "ready");
    assert.throws(() => app.get(JOB), IntegrityError);
    assert.equal(await app.resolve(JOB), "done");
    assert.notEqual(await app.resolve(JOB), undefined);
  });

  it("resolves a factory dependency through forwardRef", async () => {
    @Injectable()
    class Collaborator {
      name = "collaborator";
    }

    const TOKEN = createToken<string>("label");

    @Module({
      providers: [
        Collaborator,
        {
          provide: TOKEN,
          useFactory: (collaborator: Collaborator) => collaborator.name,
          inject: [forwardRef(() => Collaborator)],
        },
      ],
    })
    class AppModule {}

    const app = await createContext(AppModule);
    assert.equal(app.get(TOKEN), "collaborator");
  });
});
