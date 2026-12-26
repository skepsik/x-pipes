import type {
  ActionSource,
  Branching,
  CompiledGraph,
  Edge,
  Machine,
  Node,
  Operation,
  Pipe,
  RegisteredChecks,
  Source,
} from './types.js';

import { readChecks } from './checks.js';
import { PipeEngineError } from './errors.js';
import { buildStart } from './run.js';

// В черновике хранятся только операции; сужение и покрытие проверяет фасад.
type ArmPoint<Next> = {
  end: () => Next;
  fail: () => Next;
  map: (fn: Operation) => ArmPoint<Next>;
  to: (handle: object) => Next;
};
type BuiltAction<Src, Out> = {
  source: ActionSource<Src, Out> & {
    invalidOut?: () => Source<unknown, Out>;
  };
  target: DraftNode;
};
type CasePoint = { case: (literal: string) => OpenCase };
type DraftArm = { edge: DraftEdge; literal: string; predicates: Operation[] };

type DraftBranch = {
  arms: DraftArm[];
  fallback?: 'exhaustive' | DraftEdge;
  mappers: Operation[];
  path: string;
  segments: string[];
};
type DraftEdge = {
  mappers: Operation[];
  target?: 'fail' | 'final' | DraftNode;
};
type DraftNode = {
  action: Operation;
  checks: RegisteredChecks;
  continuation: DraftBranch | DraftEdge;
  invalidOut?: DraftEdge;
};

type EdgePoint = {
  close: (target: NonNullable<DraftEdge['target']>) => void;
  closeTerminal: (target: 'fail' | 'final') => void;
  map: (fn: Operation) => void;
  to: (handle: object) => void;
};
type GuardedArm = ArmPoint<More & NextCase> & {
  andWhen: (predicate: Operation) => GuardedArm;
};
type More = { when: (predicate: Operation) => GuardedArm };
type NextCase = CasePoint & {
  exhaustive: () => void;
  otherwise: () => ArmPoint<void>;
};
type OpenCase = ArmPoint<NextCase> & More;
type Point = { consume: () => void; validate: () => void };

export function pipe<In, Out>(): Pipe<In, Out> {
  const entry: DraftEdge = { mappers: [] };
  const nodes: DraftNode[] = [];
  const targets = new WeakMap<object, DraftNode>();
  let closed = false;

  function validateOpen() {
    if (closed) throw new Error('Graph is already compiled');
  }

  function buildPoint(): Point {
    let consumed = false;

    return {
      consume() {
        consumed = true;
      },
      validate() {
        validateOpen();
        if (consumed) throw new Error('Source has already been used');
      },
    };
  }

  function buildEdgePoint(edge: DraftEdge, point: Point): EdgePoint {
    function close(target: NonNullable<DraftEdge['target']>) {
      edge.target = target;
      point.consume();
    }

    return {
      close,
      closeTerminal(target: 'fail' | 'final') {
        point.validate();
        close(target);
      },
      map(fn: Operation) {
        point.validate();
        edge.mappers.push(fn);
        point.consume();
      },
      to(handle: object) {
        point.validate();
        const target = targets.get(handle);
        if (target === undefined)
          throw new Error('Target node belongs to another graph');
        close(target);
      },
    };
  }

  function buildArm<Next>(
    edge: DraftEdge,
    next: () => Next,
    point = buildPoint(),
  ): ArmPoint<Next> {
    const connectors = buildEdgePoint(edge, point);
    return {
      end: () => {
        connectors.closeTerminal('final');
        return next();
      },
      fail: () => {
        connectors.closeTerminal('fail');
        return next();
      },
      map: (fn) => {
        connectors.map(fn);
        return buildArm(edge, next);
      },
      to: (handle) => {
        connectors.to(handle);
        return next();
      },
    };
  }

  function buildBranch(branch: DraftBranch): CasePoint {
    const literals = new Set<string>();

    function buildCases(point: Point): CasePoint {
      return {
        case: (literal) => {
          point.validate();
          if (typeof literal !== 'string')
            throw new Error('Case literal must be a string');
          if (literals.has(literal))
            throw new Error(`Duplicate case literal: ${literal}`);
          const arm: DraftArm = {
            edge: { mappers: [] },
            literal,
            predicates: [],
          };
          const armPoint = buildPoint();
          literals.add(literal);
          branch.arms.push(arm);
          point.consume();
          return {
            ...buildArm(arm.edge, buildNextCase, armPoint),
            when: (predicate) => {
              armPoint.validate();
              arm.predicates.push(predicate);
              armPoint.consume();
              return buildGuardedArm(arm);
            },
          };
        },
      };
    }

    function buildNextCase(point = buildPoint()): NextCase {
      return {
        ...buildCases(point),
        exhaustive: () => {
          point.validate();
          branch.fallback = 'exhaustive';
          point.consume();
        },
        otherwise: () => {
          point.validate();
          const edge: DraftEdge = { mappers: [] };
          branch.fallback = edge;
          point.consume();
          return buildArm(edge, () => {});
        },
      };
    }

    function buildGuardedArm(arm: DraftArm): GuardedArm {
      const point = buildPoint();
      return {
        ...buildArm(arm.edge, () => buildNextGuardedCase(arm.literal), point),
        andWhen: (predicate) => {
          point.validate();
          arm.predicates.push(predicate);
          point.consume();
          return buildGuardedArm(arm);
        },
      };
    }

    function buildNextGuardedCase(literal: string): More & NextCase {
      const point = buildPoint();
      return {
        ...buildNextCase(point),
        when: (predicate) => {
          point.validate();
          const arm = {
            edge: { mappers: [] },
            literal,
            predicates: [predicate],
          };
          branch.arms.push(arm);
          point.consume();
          return buildGuardedArm(arm);
        },
      };
    }

    return buildCases(buildPoint());
  }

  function buildSourceConnectors<Src>(
    connectors: EdgePoint,
    point: Point,
  ): Omit<Source<Src, Out>, 'map'> {
    function then(action: Operation, options?: unknown) {
      point.validate();
      const { source, target } = buildActionSource(action, readChecks(options));
      connectors.close(target);
      return source;
    }

    return {
      end: (() => connectors.closeTerminal('final')) as Source<Src, Out>['end'],
      fail: () => connectors.closeTerminal('fail'),
      then: then,
      to: connectors.to,
    };
  }

  function buildSource<Src>(edge: DraftEdge): Source<Src, Out> {
    const point = buildPoint();
    const connectors = buildEdgePoint(edge, point);
    return {
      ...buildSourceConnectors<Src>(connectors, point),
      map: <R>(fn: (value: Src) => R) => {
        connectors.map(fn);
        return buildSource<R>(edge);
      },
    };
  }

  function buildActionContinuation<Src>(
    target: DraftNode,
    edge: DraftEdge,
    point = buildPoint(),
  ): ActionSource<Src, Out> {
    const connectors = buildEdgePoint(edge, point);
    const branchBy = (path: string) => {
      point.validate();
      if (typeof path !== 'string')
        throw new Error('Branch path must be a string');
      const segments = path.split('.');
      if (segments.includes(''))
        throw new Error('Branch path has an empty segment');
      const branch: DraftBranch = {
        arms: [],
        mappers: edge.mappers,
        path,
        segments,
      };
      const cases = buildBranch(branch);
      target.continuation = branch;
      point.consume();
      return cases;
    };
    return {
      ...buildSourceConnectors<Src>(connectors, point),
      branchBy: branchBy as unknown as ActionSource<Src, Out>['branchBy'],
      map: <R>(fn: (value: Src) => R) => {
        connectors.map(fn);
        return buildActionContinuation<R>(target, edge);
      },
    };
  }

  function buildActionSource(
    action: Operation,
    checks: RegisteredChecks,
  ): BuiltAction<unknown, Out> {
    const edge: DraftEdge = { mappers: [] };
    const target: DraftNode = { action, checks, continuation: edge };
    const point = buildPoint();
    const source = buildActionContinuation(target, edge, point);
    nodes.push(target);
    if (checks.out === undefined) return { source, target };
    return {
      source: {
        ...source,
        invalidOut: () => {
          point.validate();
          if (target.invalidOut !== undefined)
            throw new Error('Invalid output edge has already been opened');
          const invalidEdge: DraftEdge = { mappers: [] };
          target.invalidOut = invalidEdge;
          return buildSource(invalidEdge);
        },
      },
      target,
    };
  }

  function node(
    action: Operation,
    options?: unknown,
  ): Node<unknown, unknown, Out> {
    validateOpen();
    const { source, target } = buildActionSource(action, readChecks(options));
    const handle: Node<unknown, unknown, Out> = {
      ...source,
      in: (_value) => {},
    };
    targets.set(handle, target);
    return handle;
  }

  function compile(): Machine<In, Out> {
    validateOpen();
    const keys = new Map(nodes.map((target, key) => [target, key] as const));

    function compileEdge({ mappers, target }: DraftEdge): Edge {
      if (target === undefined) throw new Error('Edge has no target');
      if (typeof target === 'string') return { mappers, target };
      const key = keys.get(target);
      if (key === undefined)
        throw new Error('Target node is missing from the graph');
      return { mappers, target: key };
    }

    function compileBranch({
      arms,
      fallback,
      mappers,
      path,
      segments,
    }: DraftBranch): Branching {
      if (arms.length === 0) throw new Error('Branch has no cases');
      const compiledArms = arms.map(({ edge, literal, predicates }) => ({
        edge: compileEdge(edge),
        literal,
        predicates,
      }));
      if (fallback === undefined) throw new Error('Branch is not complete');
      return {
        arms: compiledArms,
        fallback: fallback === 'exhaustive' ? fallback : compileEdge(fallback),
        mappers,
        path,
        segments,
      };
    }

    const graph: CompiledGraph = {
      entry: compileEdge(entry),
      steps: nodes.map(({ action, checks, continuation, invalidOut }) => ({
        action,
        checks,
        continuation:
          'path' in continuation
            ? compileBranch(continuation)
            : compileEdge(continuation),
        invalidOut:
          invalidOut === undefined ? undefined : compileEdge(invalidOut),
      })),
    };
    try {
      const start = buildStart<In, Out>(graph);
      closed = true;
      return { start };
    } catch (cause) {
      throw new PipeEngineError('compile', cause);
    }
  }

  return {
    ...buildSource<In>(entry),
    compile,
    node: node,
  };
}
