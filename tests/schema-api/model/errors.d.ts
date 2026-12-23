export declare class PipeError extends Error {
  constructor(message: string, options?: ErrorOptions);
}
export declare class PipeEngineError extends PipeError {
  cause: unknown;
  constructor(operation: 'compile' | 'start', cause: unknown);
}
export declare class PipeFailure extends PipeError {
  cause: unknown;
  constructor(cause: unknown);
}
export declare class PipeRoutingError extends PipeError {
  constructor(path: string);
}
export declare class PipeValidationError extends PipeError {
  constructor(boundary: 'in' | 'out', cause: unknown);
  readonly boundary: 'in' | 'out';
  cause: unknown;
}
