import { PipeEngineError, PipeError, PipeFailure } from 'x-pipes'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? true
  : false
type Expect<T extends true> = T

type BaseArguments = Expect<Equal<ConstructorParameters<typeof PipeError>, [string, ErrorOptions?]>>
type EngineArguments = Expect<Equal<ConstructorParameters<typeof PipeEngineError>, ['compile' | 'start', unknown]>>
type FailureArguments = Expect<Equal<ConstructorParameters<typeof PipeFailure>, [unknown]>>

const failure = new PipeFailure(undefined)
const failureBase: PipeError = failure
type FailureCause = Expect<Equal<typeof failure.cause, unknown>>

const engine = new PipeEngineError('start', undefined)
const base: PipeError = engine
const error: Error = base
type EngineCause = Expect<Equal<typeof engine.cause, unknown>>

// @ts-expect-error — публичная операция ограничена compile и start
new PipeEngineError('subscribe', undefined)
