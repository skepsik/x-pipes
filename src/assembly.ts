import { buildStart } from './run.js'
import { PipeEngineError } from './errors.js'
import type { CompiledGraph, Edge, Machine, Node, Operation, Pipe, Source } from './types.js'

type DraftEdge = { mappers: Operation[]; target?: DraftNode | 'final' | 'fail' }
type DraftNode = { action: Operation; edge: DraftEdge }

export function pipe<In, Out>(): Pipe<In, Out> {
  const entry: DraftEdge = { mappers: [] }
  const nodes: DraftNode[] = []
  const targets = new WeakMap<object, DraftNode>()
  let closed = false

  function validateOpen() {
    if (closed) throw new Error('Graph is already compiled')
  }

  function buildNode(action: Operation): DraftNode {
    return { action, edge: { mappers: [] } }
  }

  function buildSource<Src>(edge: DraftEdge): Source<Src, Out> {
    let consumed = false

    function validateSource() {
      validateOpen()
      if (consumed) throw new Error('Source has already been used')
    }

    function closeTerminal(target: 'final' | 'fail') {
      validateSource()
      edge.target = target
      consumed = true
    }

    return {
      map: <R>(fn: (value: Src) => R) => {
        validateSource()
        const next = buildSource<R>(edge)
        edge.mappers.push(fn)
        consumed = true
        return next
      },
      then: <R>(action: (value: Src) => R) => {
        validateSource()
        const target = buildNode(action)
        const next = buildSource<Awaited<R>>(target.edge)
        nodes.push(target)
        edge.target = target
        consumed = true
        return next
      },
      to: (handle) => {
        validateSource()
        const target = targets.get(handle)
        if (target === undefined) throw new Error('Target node belongs to another graph')
        edge.target = target
        consumed = true
      },
      fail: () => closeTerminal('fail'),
      end: (() => closeTerminal('final')) as Source<Src, Out>['end'],
    }
  }

  function node<P, R>(action: (value: P) => R): Node<P, Awaited<R>, Out> {
    validateOpen()
    const target = buildNode(action)
    const handle: Node<P, Awaited<R>, Out> = {
      ...buildSource<Awaited<R>>(target.edge),
      in: (_value) => {},
    }
    nodes.push(target)
    targets.set(handle, target)
    return handle
  }

  function compile(): Machine<In, Out> {
    validateOpen()
    const keys = new Map(nodes.map((target, key) => [target, key] as const))

    function compileEdge({ mappers, target }: DraftEdge): Edge {
      if (target === undefined) throw new Error('Edge has no target')
      if (typeof target === 'string') return { mappers, target }
      const key = keys.get(target)
      if (key === undefined) throw new Error('Target node is missing from the graph')
      return { mappers, target: key }
    }

    const graph: CompiledGraph = {
      entry: compileEdge(entry),
      steps: nodes.map(({ action, edge }) => ({ action, edge: compileEdge(edge) })),
    }
    try {
      const start = buildStart<In, Out>(graph)
      closed = true
      return { start }
    } catch (cause) {
      throw new PipeEngineError('compile', cause)
    }
  }

  return { ...buildSource<In>(entry), node, compile }
}
