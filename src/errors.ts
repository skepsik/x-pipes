export class PipeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PipeError';
  }
}

export class PipeEngineError extends PipeError {
  declare cause: unknown;

  constructor(operation: 'compile' | 'start', cause: unknown) {
    super(`Pipeline engine failed during ${operation}`, { cause });
    this.name = 'PipeEngineError';
  }
}

export class PipeFailure extends PipeError {
  declare cause: unknown;

  constructor(cause: unknown) {
    super(typeof cause === 'string' ? cause : 'Pipeline failed', { cause });
    this.name = 'PipeFailure';
  }
}

export class PipeRoutingError extends PipeError {
  constructor(path: string) {
    super(`No matching branch for ${path}`);
    this.name = 'PipeRoutingError';
  }
}

export class PipeValidationError extends PipeError {
  readonly boundary: 'in' | 'out';
  declare cause: unknown;

  constructor(boundary: 'in' | 'out', cause: unknown) {
    super(`Validation failed at ${boundary}`, { cause });
    this.name = 'PipeValidationError';
    this.boundary = boundary;
  }
}
