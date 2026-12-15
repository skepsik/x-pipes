export interface Source<Src, Out> {
  map: <R>(fn: (value: Src) => R) => Source<R, Out>
  then: <R>(action: (value: Src) => R) => Source<Awaited<R>, Out>
  to: <S, R>(target: Node<Src, S, R>) => void
  fail: () => void
  end: [Src] extends [Out]
    ? () => void
    : {
        readonly error: 'Source output is incompatible with graph output'
        readonly actual: Src
        readonly expected: Out
      }
}

export interface Node<In, Src, Out> extends Source<Src, Out> {
  readonly in: (value: In) => void
}

export interface Pipe<In, Out> extends Source<In, Out> {
  node: <P, R>(action: (value: P) => R) => Node<P, Awaited<R>, Out>
  compile: () => Machine<In, Out>
}

export interface Machine<In, Out> {
  start: (input: In) => Promise<Awaited<Out>>
}

export type Operation = (value: never) => unknown

export interface Edge {
  readonly target: number | 'final' | 'fail'
  readonly mappers: readonly Operation[]
}

export interface CompiledGraph {
  readonly entry: Edge
  readonly steps: readonly { readonly action: Operation; readonly edge: Edge }[]
}
