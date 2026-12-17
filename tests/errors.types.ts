import type { PipeError } from 'x-pipes';

import { PipeEngineError, PipeFailure } from 'x-pipes';

type _BaseArguments = Expect<
  Equal<ConstructorParameters<typeof PipeError>, [string, ErrorOptions?]>
>;
type _EngineArguments = Expect<
  Equal<
    ConstructorParameters<typeof PipeEngineError>,
    ['compile' | 'start', unknown]
  >
>;

type _FailureArguments = Expect<
  Equal<ConstructorParameters<typeof PipeFailure>, [unknown]>
>;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

const failure = new PipeFailure(undefined);
const _failureBase: PipeError = failure;
type _FailureCause = Expect<Equal<typeof failure.cause, unknown>>;

const engine = new PipeEngineError('start', undefined);
const base: PipeError = engine;
const _error: Error = base;
type _EngineCause = Expect<Equal<typeof engine.cause, unknown>>;

// @ts-expect-error — публичная операция ограничена compile и start
new PipeEngineError('subscribe', undefined);
