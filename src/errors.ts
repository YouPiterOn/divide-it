import { tokenName } from "./types.js";

export class DivideItError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnknownDependencyError extends DivideItError {
  readonly token: unknown;

  constructor(token: unknown, detail: string) {
    super(detail);
    this.token = token;
  }
}

export class CircularDependencyError extends DivideItError {}

export class UnknownExportError extends DivideItError {}

export class AmbiguousDependencyError extends DivideItError {}

export class InvalidProviderError extends DivideItError {}

export class InvalidModuleError extends DivideItError {}

export class MissingDecoratorMetadataError extends DivideItError {
  constructor(typeName: string) {
    super(
      `${typeName} declares constructor parameters, but no dependency metadata was emitted. ` +
        `Add @Injectable() (or @Inject() on each parameter) and compile with experimentalDecorators and emitDecoratorMetadata.`,
    );
  }
}

export class UnresolvedTypeError extends DivideItError {}

export function dependencyPath(frames: string[]): string {
  return frames.join(" -> ");
}

export function describeToken(token: unknown): string {
  return tokenName(token);
}
