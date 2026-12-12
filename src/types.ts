import type { definitionGraph, inBrand, syncBrand } from './symbols.js'

export type HasPromise<T> = [T] extends [never]
  ? false
  : T extends unknown
    ? [T] extends [Promise<any>]
      ? true
      : false
    : never

type IsVoid<T> = [T] extends [void]
  ? [T] extends [undefined]
    ? false
    : true
  : false

type HasVoid<T> = [T] extends [never]
  ? false
  : T extends unknown
    ? IsVoid<T>
    : never

export type NoVoid<T> = [HasVoid<T>] extends [false] ? unknown : never

type HidesWide<T> = [Promise<unknown>] extends [T]
  ? [T] extends [Promise<any>]
    ? false
    : true
  : false

export type SafeReturn<T> = true extends HidesWide<T> ? never : T

type MapArgsEnd<T, Result> = [T] extends [Result]
  ? [map?: (out: T) => Result]
  : [(out: T) => Result]

type MapArgs<T, In> = [T] extends [In]
  ? [map?: (out: T) => In]
  : [(out: T) => In]

export type EdgeValue<R, Sync extends boolean> = [Sync] extends [true] ? R : Awaited<R>

export interface Tail<Src, Out extends NoVoid<Out>, Sync extends boolean> {
  then: <R>(step: (value: Src) => SafeReturn<R>) => Tail<EdgeValue<R, Sync>, Out, Sync>
  end: (...map: MapArgsEnd<Src, Out>) => void
  to: <In extends NoVoid<In>, S, R extends NoVoid<R>>(
    target: Place<In, S, R, Sync>,
    ...map: MapArgs<Src, In>
  ) => void
}

export type Place<
  In extends NoVoid<In>,
  Src,
  Result extends NoVoid<Result>,
  Sync extends boolean,
> = Tail<Src, Result, Sync> & {
  readonly in: (value: In) => void
  readonly [inBrand]: (value: In) => In
  readonly [syncBrand]: Sync
}

export interface Pipe<In extends NoVoid<In>, Out extends NoVoid<Out>, Sync extends boolean>
  extends Tail<In, Out, Sync> {
  place: <P extends NoVoid<P>, R>(
    step: (value: P) => SafeReturn<R>,
  ) => Place<P, EdgeValue<R, Sync>, Out, Sync>
  compile: () => GraphDefinition<In, Out, Sync>
}

export type Operation = (value: never) => unknown

export interface Edge {
  readonly target: number | 'final'
  readonly map?: Operation
}

export interface CompiledGraph {
  readonly entry: Edge
  readonly steps: readonly { readonly step: Operation; readonly edge: Edge }[]
  readonly final: 'final'
}

declare const graphTypes: unique symbol

export type GraphDefinition<In, Out, Sync extends boolean> = {
  readonly sync: Sync
  readonly [definitionGraph]: CompiledGraph
  readonly [graphTypes]?: (input: In) => Out
} & ([Sync] extends [true] ? unknown : { start: (input: In) => Promise<Awaited<Out>> })
