type End<Src, Out, Next> = [Src] extends [Out]
  ? () => Next
  : {
      readonly error: 'Source output is incompatible with graph output'
      readonly actual: Src
      readonly expected: Out
    }

export interface Source<Src, Out> {
  map: <R>(fn: (value: Src) => R) => Source<R, Out>
  then: <R>(action: (value: Src) => R) => ActionSource<Awaited<R>, Out>
  to: <S, R>(target: Node<Src, S, R>) => void
  fail: () => void
  end: End<Src, Out, void>
}

export interface ActionSource<Src, Out> extends Source<Src, Out>, Branch<Src, Out> {
  map: <R>(fn: (value: Src) => R) => ActionSource<R, Out>
}

export interface Node<In, Src, Out> extends ActionSource<Src, Out> {
  readonly in: (value: In) => void
}

export interface Pipe<In, Out> extends Source<In, Out> {
  node: <P, R>(action: (value: P) => R) => Node<P, Awaited<R>, Out>
  compile: () => Machine<In, Out>
}

export interface Machine<In, Out> {
  start: (input: In) => Promise<Awaited<Out>>
}

type Single<T, All = T> = T extends unknown ? [All] extends [T] ? T : never : never

// После удаления индексных сигнатур keyof оставляет общие именованные ключи.
type KnownKeys<T> = keyof {
  [K in keyof T as {} extends Record<K, unknown> ? never : K]: T[K]
}

type IsLiteral<T> = T extends string
  ? {} extends Record<T, unknown> ? false : true
  : false

type Leaf<T, P extends string> =
  [T] extends [object]
    ? P extends `${infer K}.${infer Rest}`
      ? K extends '' ? never : K extends KnownKeys<T> & keyof T ? Leaf<T[K], Rest> : never
      : P extends '' ? never : P extends KnownKeys<T> & keyof T
        ? false extends IsLiteral<T[P]> ? never : T[P]
        : never
    : never

type NarrowAt<T, P extends string, V> = T extends unknown
  ? P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
      ? [NarrowAt<T[K], Rest, V>] extends [never] ? never
        : T & { [F in K]: NarrowAt<T[F], Rest, V> }
      : never
    : P extends keyof T
      ? V extends T[P] ? T & { [F in P]: V } : never
      : never
  : never

type Arm<T, Out, Next> = {
  map: <R>(fn: (value: T) => R) => Arm<R, Out, Next>
  to: <S, O>(target: Node<T, S, O>) => Next
  fail: () => Next
  end: End<T, Out, Next>
}

type Guard<T> = (value: T) => boolean
type Guarded<T, Out, Next> = Arm<T, Out, Next> & {
  andWhen: (fn: Guard<T>) => Guarded<T, Out, Next>
}

type Exhaustive<Missing> = [Missing] extends [never]
  ? () => void
  : {
      readonly error: 'Non-exhaustive branching'
      readonly missing: Missing
    }

// Учитываем литерал дискриминатора, даже при более узком типе аргумента.
type SelectedLiteral<Kind, Arg> = [Arg] extends [never] ? never
  : Single<Kind extends unknown ? [Arg] extends [Kind] ? Kind : never : never>

type CaseArm<T, Out, P extends string, Used, V> =
  Arm<NarrowAt<T, P, V>, Out, NextCase<T, Out, P, Used | V>>
  & More<T, Out, P, Used | V, V>

type Cases<T, Out, P extends string, Used = never> = {
  case: <V extends Exclude<Leaf<T, P>, Used>>(
    ...args: [value: V] & ([SelectedLiteral<Leaf<T, P>, V>] extends [never] ? never : unknown)
  ) => CaseArm<T, Out, P, Used, SelectedLiteral<Leaf<T, P>, V>>
}

type NextCase<T, Out, P extends string, Used> = Cases<T, Out, P, Used> & {
  otherwise: () => Arm<T, Out, void>
  exhaustive: Exhaustive<Exclude<Leaf<T, P>, Used>>
}

type More<T, Out, P extends string, Used, V> = {
  when: (fn: Guard<NarrowAt<T, P, V>>) =>
    Guarded<NarrowAt<T, P, V>, Out,
      NextCase<T, Out, P, Used> & More<T, Out, P, Used, V>>
}

type Branch<T, Out> = {
  branchBy: <P extends string>(
    ...args: [path: P] & ([Single<P>] extends [never] ? never : [Leaf<T, P>] extends [never] ? never : unknown)
  ) => Cases<T, Out, P>
}

export type Operation = (value: never) => unknown

export interface Edge {
  readonly target: number | 'final' | 'fail'
  readonly mappers: readonly Operation[]
}

export interface Branching {
  readonly path: string
  readonly segments: readonly string[]
  readonly mappers: readonly Operation[]
  readonly arms: readonly {
    readonly literal: string
    readonly predicates: readonly Operation[]
    readonly edge: Edge
  }[]
  readonly fallback: Edge | 'exhaustive'
}

export interface CompiledGraph {
  readonly entry: Edge
  readonly steps: readonly { readonly action: Operation; readonly continuation: Edge | Branching }[]
}
