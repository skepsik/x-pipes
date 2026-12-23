import type { Pipe } from './types.js';
export type {
  ActionOptions,
  CheckResult,
  Machine,
  Node,
  Pipe,
  Source,
} from './types.js';
export * from './errors.js';
export declare function pipe<In, Out>(): Pipe<In, Out>;
