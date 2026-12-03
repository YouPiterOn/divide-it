import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CircularDependencyError,
  Inject,
  Injectable,
  IntegrityError,
  Module,
  createContext,
  forwardRef,
} from "../src/index.js";

describe("circular dependencies", () => {
  it("rejects a constructor cycle that is not forwarded", async () => {
    interface Peer {}

    @Injectable()
    class A {
      constructor(@Inject("B") readonly peer: Peer) {}
    }

    @Injectable()
    class B {
      constructor(@Inject("A") readonly peer: Peer) {}
    }

    @Module({
      providers: [
        { provide: "A", useClass: A },
        { provide: "B", useClass: B },
      ],
    })
    class AppModule {}

    await assert.rejects(createContext(AppModule), CircularDependencyError);
  });

  it("constructs a forwarded cycle and exposes both instances afterwards", async () => {
    interface AView {
      ping(): string;
      other: BView;
    }
    interface BView {
      ping(): string;
      other: AView;
    }

    @Injectable()
    class A {
      constructor(@Inject(forwardRef(() => B)) readonly other: BView) {}
      ping(): string {
        return "a";
      }
    }

    @Injectable()
    class B {
      constructor(@Inject(forwardRef(() => A)) readonly other: AView) {}
      ping(): string {
        return "b";
      }
    }

    @Module({
      imports: [forwardRef(() => OtherModule)],
      providers: [A],
      exports: [A],
    })
    class AppModule {}

    @Module({
      imports: [forwardRef(() => AppModule)],
      providers: [B],
      exports: [B],
    })
    class OtherModule {}

    const app = await createContext(AppModule);
    const a = app.get(A);
    const b = app.get(B);
    assert.equal(a.other.ping(), "b");
    assert.equal(b.other.ping(), "a");
    assert.equal(a.other.other.ping(), "a");
    assert.ok(b.other instanceof A);
    assert.ok(a.other instanceof B);
  });

  it("refuses to use the forwarded partner while its constructor is still running", async () => {
    interface AView {
      ping(): string;
    }
    interface BView {
      ping(): string;
    }

    const seen: string[] = [];

    @Injectable()
    class A {
      constructor(@Inject(forwardRef(() => B)) readonly other: BView) {
        seen.push(`a:${other.ping()}`);
      }
      ping(): string {
        return "a";
      }
    }

    @Injectable()
    class B {
      constructor(@Inject(forwardRef(() => A)) readonly other: AView) {
        seen.push("b");
        assert.throws(() => other.ping(), IntegrityError);
      }
      ping(): string {
        return "b";
      }
    }

    @Module({
      imports: [forwardRef(() => PartnerModule)],
      providers: [A],
      exports: [A],
    })
    class AppModule {}

    @Module({
      imports: [forwardRef(() => AppModule)],
      providers: [B],
      exports: [B],
    })
    class PartnerModule {}

    const app = await createContext(AppModule);
    assert.deepEqual(seen, ["b", "a:b"]);
    assert.equal(app.get(A).other.ping(), "b");
  });
});
