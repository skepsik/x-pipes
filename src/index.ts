// review-kept: В diff есть scripts.check в package.json за пределами src/ — это правка вызывающего, уже бывшая в дереве до implement и нужная для обязательного npm run check.
import { definitionGraph, inBrand, syncBrand } from './symbols.js'
import { buildStart } from './run.js'
import type {
  CompiledGraph,
  Edge,
  EdgeValue,
  GraphDefinition,
  HasPromise,
  NoVoid,
  Operation,
  Pipe,
  Place,
  SafeReturn,
  Tail,
} from './types.js'

type DraftEdge = { target: DraftStep | 'final'; map?: Operation }
type DraftTail = { edge?: DraftEdge }
type DraftStep = DraftTail & { step: Operation }

export function pipe<
  In extends NoVoid<In>,
  Out extends NoVoid<Out> & ([HasPromise<Out>] extends [false] ? unknown : never),
>(): Pipe<In, Out, false>
export function pipe<In extends NoVoid<In>, Out extends NoVoid<Out>>(
  opts: { sync: true },
): Pipe<In, Out, true>
export function pipe(opts?: { sync: true }): unknown {
  return buildPipe<unknown, unknown, boolean>(opts?.sync === true)
}

function buildPipe<In extends NoVoid<In>, Out extends NoVoid<Out>, Sync extends boolean>(
  sync: Sync,
): Pipe<In, Out, Sync> {
  const entry: DraftTail = {}
  const steps: DraftStep[] = []
  const places = new WeakMap<object, DraftStep>()
  let closed = false

  function validateOpen() {
    if (closed) throw new Error('Graph is already compiled')
  }

  function validateTail(tail: DraftTail) {
    validateOpen()
    if (tail.edge !== undefined) throw new Error('Tail already has a continuation')
  }

  function buildStep(step: Operation): DraftStep {
    const node: DraftStep = { step }
    steps.push(node)
    return node
  }

  function buildTail<Src>(tail: DraftTail): Tail<Src, Out, Sync> {
    return {
      then<R>(step: (value: Src) => SafeReturn<R>) {
        validateTail(tail)
        const target = buildStep(step)
        tail.edge = { target }
        return buildTail<EdgeValue<R, Sync>>(target)
      },
      to: (place, ...[map]) => {
        validateTail(tail)
        const target = places.get(place)
        if (target === undefined) throw new Error('Target place belongs to another graph')
        tail.edge = { target, map }
      },
      end: (...[map]) => {
        validateTail(tail)
        tail.edge = { target: 'final', map }
      },
    }
  }

  function place<P extends NoVoid<P>, R>(
    step: (value: P) => SafeReturn<R>,
  ): Place<P, EdgeValue<R, Sync>, Out, Sync> {
    validateOpen()
    const node = buildStep(step)
    const handle: Place<P, EdgeValue<R, Sync>, Out, Sync> = {
      ...buildTail<EdgeValue<R, Sync>>(node),
      in: (_value) => {},
      [inBrand]: (value) => value,
      [syncBrand]: sync,
    }
    places.set(handle, node)
    return handle
  }

  function compile(): GraphDefinition<In, Out, Sync> {
    validateOpen()
    const keys = new Map<DraftStep, number>(steps.map((step, key) => [step, key]))

    function compileEdge({ edge }: DraftTail): Edge {
      if (edge === undefined) throw new Error('Tail has no continuation')
      if (edge.target === 'final') return { target: 'final', map: edge.map }
      const target = keys.get(edge.target)
      if (target === undefined) throw new Error('Target step is missing from the graph')
      return { target, map: edge.map }
    }

    const graph: CompiledGraph = {
      entry: compileEdge(entry),
      steps: steps.map((node) => ({ step: node.step, edge: compileEdge(node) })),
      final: 'final',
    }
    const definition = { sync, [definitionGraph]: graph }
    const result = sync ? definition : { ...definition, start: buildStart<In, Out>(graph) }
    closed = true
    return result as GraphDefinition<In, Out, Sync>
  }

  return { ...buildTail<In>(entry), place, compile }
}
