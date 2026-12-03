import { tokenName } from "./types.js";

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnknownDependencyError extends IntegrityError {
  readonly token: unknown;

  constructor(token: unknown, detail: string) {
    super(detail);
    this.token = token;
  }
}

export class CircularDependencyError extends IntegrityError {}

export class UnknownExportError extends IntegrityError {}

export class AmbiguousDependencyError extends IntegrityError {}

export class InvalidProviderError extends IntegrityError {}

export class InvalidModuleError extends IntegrityError {}

export class MissingDecoratorMetadataError extends IntegrityError {
  constructor(typeName: string) {
    super(
      `${typeName} declares constructor parameters, but no dependency metadata was emitted. ` +
        `Add @Injectable() (or @Inject() on each parameter) and compile with experimentalDecorators and emitDecoratorMetadata.`,
    );
  }
}

export class UnresolvedTypeError extends IntegrityError {}

export function dependencyPath(frames: string[]): string {
  return frames.join(" -> ");
}

export function describeToken(token: unknown): string {
  return tokenName(token);
}
