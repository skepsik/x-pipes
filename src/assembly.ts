import { buildStart } from './run.js'
import { PipeEngineError } from './errors.js'
import type { ActionSource, Branching, CompiledGraph, Edge, Machine, Node, Operation, Pipe, Source } from './types.js'

type DraftEdge = { mappers: Operation[]; target?: DraftNode | 'final' | 'fail' }
type DraftArm = { literal: string; predicates: Operation[]; edge: DraftEdge }
type DraftBranch = {
  path: string
  segments: string[]
  mappers: Operation[]
  arms: DraftArm[]
  fallback?: DraftEdge | 'exhaustive'
}
type DraftNode = { action: Operation; continuation: DraftEdge | DraftBranch }

type Point = { validate: () => void; consume: () => void }
type EdgePoint = {
  map: (fn: Operation) => void
  to: (handle: object) => void
  closeTerminal: (target: 'final' | 'fail') => void
  close: (target: NonNullable<DraftEdge['target']>) => void
}
type BuiltAction<Src, Out> = {
  target: DraftNode
  source: ActionSource<Src, Out>
}

// В черновике хранятся только операции; сужение и покрытие проверяет фасад.
type ArmPoint<Next> = {
  map: (fn: Operation) => ArmPoint<Next>
  to: (handle: object) => Next
  end: () => Next
  fail: () => Next
}
type CasePoint = { case: (literal: string) => OpenCase }
type NextCase = CasePoint & { otherwise: () => ArmPoint<void>; exhaustive: () => void }
type More = { when: (predicate: Operation) => GuardedArm }
type OpenCase = ArmPoint<NextCase> & More
type GuardedArm = ArmPoint<NextCase & More> & { andWhen: (predicate: Operation) => GuardedArm }

export function pipe<In, Out>(): Pipe<In, Out> {
  const entry: DraftEdge = { mappers: [] }
  const nodes: DraftNode[] = []
  const targets = new WeakMap<object, DraftNode>()
  let closed = false

  function validateOpen() {
    if (closed) throw new Error('Graph is already compiled')
  }

  function buildPoint(): Point {
    let consumed = false

    return {
      validate() {
        validateOpen()
        if (consumed) throw new Error('Source has already been used')
      },
      consume() {
        consumed = true
      },
    }
  }

  function buildEdgePoint(edge: DraftEdge, point: Point): EdgePoint {
    function close(target: NonNullable<DraftEdge['target']>) {
      edge.target = target
      point.consume()
    }

    return {
      map(fn: Operation) {
        point.validate()
        edge.mappers.push(fn)
        point.consume()
      },
      to(handle: object) {
        point.validate()
        const target = targets.get(handle)
        if (target === undefined) throw new Error('Target node belongs to another graph')
        close(target)
      },
      closeTerminal(target: 'final' | 'fail') {
        point.validate()
        close(target)
      },
      close,
    }
  }

  function buildArm<Next>(edge: DraftEdge, next: () => Next, point = buildPoint()): ArmPoint<Next> {
    const connectors = buildEdgePoint(edge, point)
    return {
      map: (fn) => {
        connectors.map(fn)
        return buildArm(edge, next)
      },
      to: (handle) => {
        connectors.to(handle)
        return next()
      },
      end: () => {
        connectors.closeTerminal('final')
        return next()
      },
      fail: () => {
        connectors.closeTerminal('fail')
        return next()
      },
    }
  }

  function buildBranch(branch: DraftBranch): CasePoint {
    const literals = new Set<string>()

    function buildCases(point: Point): CasePoint {
      return {
        case: (literal) => {
          point.validate()
          if (typeof literal !== 'string') throw new Error('Case literal must be a string')
          if (literals.has(literal)) throw new Error(`Duplicate case literal: ${literal}`)
          const arm: DraftArm = { literal, predicates: [], edge: { mappers: [] } }
          const armPoint = buildPoint()
          literals.add(literal)
          branch.arms.push(arm)
          point.consume()
          return {
            ...buildArm(arm.edge, buildNextCase, armPoint),
            when: (predicate) => {
              armPoint.validate()
              arm.predicates.push(predicate)
              armPoint.consume()
              return buildGuardedArm(arm)
            },
          }
        },
      }
    }

    function buildNextCase(point = buildPoint()): NextCase {
      return {
        ...buildCases(point),
        otherwise: () => {
          point.validate()
          const edge: DraftEdge = { mappers: [] }
          branch.fallback = edge
          point.consume()
          return buildArm(edge, () => {})
        },
        exhaustive: () => {
          point.validate()
          branch.fallback = 'exhaustive'
          point.consume()
        },
      }
    }

    function buildGuardedArm(arm: DraftArm): GuardedArm {
      const point = buildPoint()
      return {
        ...buildArm(arm.edge, () => buildNextGuardedCase(arm.literal), point),
        andWhen: (predicate) => {
          point.validate()
          arm.predicates.push(predicate)
          point.consume()
          return buildGuardedArm(arm)
        },
      }
    }

    function buildNextGuardedCase(literal: string): NextCase & More {
      const point = buildPoint()
      return {
        ...buildNextCase(point),
        when: (predicate) => {
          point.validate()
          const arm = { literal, predicates: [predicate], edge: { mappers: [] } }
          branch.arms.push(arm)
          point.consume()
          return buildGuardedArm(arm)
        },
      }
    }

    return buildCases(buildPoint())
  }

  function buildSourceConnectors<Src>(connectors: EdgePoint, point: Point): Omit<Source<Src, Out>, 'map'> {
    return {
      then: <R>(action: (value: Src) => R) => {
        point.validate()
        const { target, source } = buildActionSource<Awaited<R>>(action)
        connectors.close(target)
        return source
      },
      to: connectors.to,
      fail: () => connectors.closeTerminal('fail'),
      end: (() => connectors.closeTerminal('final')) as Source<Src, Out>['end'],
    }
  }

  function buildSource<Src>(edge: DraftEdge): Source<Src, Out> {
    const point = buildPoint()
    const connectors = buildEdgePoint(edge, point)
    return {
      ...buildSourceConnectors<Src>(connectors, point),
      map: <R>(fn: (value: Src) => R) => {
        connectors.map(fn)
        return buildSource<R>(edge)
      },
    }
  }

  function buildActionContinuation<Src>(target: DraftNode, edge: DraftEdge): ActionSource<Src, Out> {
    const point = buildPoint()
    const connectors = buildEdgePoint(edge, point)
    const branchBy = (path: string) => {
      point.validate()
      if (typeof path !== 'string') throw new Error('Branch path must be a string')
      const segments = path.split('.')
      if (segments.includes('')) throw new Error('Branch path has an empty segment')
      const branch: DraftBranch = { path, segments, mappers: edge.mappers, arms: [] }
      const cases = buildBranch(branch)
      target.continuation = branch
      point.consume()
      return cases
    }
    return {
      ...buildSourceConnectors<Src>(connectors, point),
      map: <R>(fn: (value: Src) => R) => {
        connectors.map(fn)
        return buildActionContinuation<R>(target, edge)
      },
      branchBy: branchBy as unknown as ActionSource<Src, Out>['branchBy'],
    }
  }

  function buildActionSource<Src>(action: Operation): BuiltAction<Src, Out> {
    const edge: DraftEdge = { mappers: [] }
    const target: DraftNode = { action, continuation: edge }
    nodes.push(target)
    return { target, source: buildActionContinuation<Src>(target, edge) }
  }

  function node<P, R>(action: (value: P) => R): Node<P, Awaited<R>, Out> {
    validateOpen()
    const { target, source } = buildActionSource<Awaited<R>>(action)
    const handle: Node<P, Awaited<R>, Out> = {
      ...source,
      in: (_value) => {},
    }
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

    function compileBranch({ path, segments, mappers, arms, fallback }: DraftBranch): Branching {
      if (arms.length === 0) throw new Error('Branch has no cases')
      const compiledArms = arms.map(({ literal, predicates, edge }) => ({
        literal, predicates, edge: compileEdge(edge),
      }))
      if (fallback === undefined) throw new Error('Branch is not complete')
      return {
        path, segments, mappers, arms: compiledArms,
        fallback: fallback === 'exhaustive' ? fallback : compileEdge(fallback),
      }
    }

    const graph: CompiledGraph = {
      entry: compileEdge(entry),
      steps: nodes.map(({ action, continuation }) => ({
        action,
        continuation: 'path' in continuation ? compileBranch(continuation) : compileEdge(continuation),
      })),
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
