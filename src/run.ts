import { createActor, fromPromise, setup } from 'xstate';

import type {
  Branching,
  CompiledGraph,
  Edge,
  Operation,
  RegisteredCheck,
} from './types.js';

import { runCheck } from './checks.js';
import {
  PipeEngineError,
  PipeFailure,
  PipeRoutingError,
  PipeValidationError,
} from './errors.js';

type DoneArgs = { context: SlotContext; event: DoneEvent };
type DoneEvent = { output?: unknown; type: string };
type OutputVerdict =
  | { readonly diagnostics: unknown; readonly success: false }
  | { readonly success: true };
type RunState = {
  branchInput?: { event: DoneEvent; value: unknown };
  failure?: { reason: unknown };
  outputVerdict?: { event: DoneEvent; verdict: OutputVerdict };
};
type SlotContext = { remaining: number; run: RunState; slot: unknown };

export function buildStart<In, Out>(graph: CompiledGraph) {
  const actors = Object.fromEntries(
    graph.steps.map(
      ({ action, checks }, key) =>
        [
          stateKey(key),
          fromPromise(({ input }: { input: SlotContext }) =>
            runAction(action, checks.in, input),
          ),
        ] as const,
    ),
  );
  const types: { context?: SlotContext; input?: SlotContext } = {};
  const machineSetup = setup({ actors, types });

  function enterTarget(edge: Edge, slot: unknown) {
    return typeof edge.target === 'number'
      ? { remaining: graph.steps[edge.target].checks.retryOut, slot }
      : { slot };
  }

  function buildDoneTransition(
    edge: Edge,
    source: number,
    readInput = ({ event }: DoneArgs) => event.output,
  ) {
    return {
      actions: machineSetup.assign((args) =>
        enterTarget(
          edge,
          transferEdge(edge, readInput(args), args.context.run),
        ),
      ),
      reenter: edge.target === source,
      target: stateKey(edge.target),
    };
  }

  function buildBranchTransitions(branch: Branching, source: number) {
    function readInput({ context: { run }, event }: DoneArgs) {
      if (branch.mappers.length === 0) return event.output;
      if (run.branchInput?.event === event) return run.branchInput.value;
      const value = applyMappers(branch.mappers, event.output, run);
      run.branchInput = { event, value };
      return value;
    }

    function takeInput(args: DoneArgs) {
      const value = readInput(args);
      delete args.context.run.branchInput;
      return value;
    }

    const fallback =
      branch.fallback === 'exhaustive'
        ? {
            actions: machineSetup.assign(({ context: { run } }) => {
              delete run.branchInput;
              return failTransition(run, new PipeRoutingError(branch.path));
            }),
            target: 'final',
          }
        : buildDoneTransition(branch.fallback, source, takeInput);
    return [
      ...branch.arms.map((arm) => ({
        ...buildDoneTransition(arm.edge, source, takeInput),
        guard: buildGuard(branch.segments, arm, readInput),
      })),
      fallback,
    ];
  }

  function buildInvalidOutTransition(
    check: RegisteredCheck,
    edge: Edge | undefined,
    source: number,
  ) {
    const readVerdict = buildOutputCheck(check);
    function readInvalidInput(args: DoneArgs) {
      const verdict = readVerdict(args);
      if (verdict.success) throw new Error('Expected invalid output');
      return { diagnostics: verdict.diagnostics, input: args.context.slot };
    }
    const guard = (args: DoneArgs) => !readVerdict(args).success;
    if (edge !== undefined)
      return { ...buildDoneTransition(edge, source, readInvalidInput), guard };
    return {
      actions: machineSetup.assign((args) =>
        failTransition(
          args.context.run,
          new PipeValidationError('out', readInvalidInput(args).diagnostics),
        ),
      ),
      guard,
      target: 'final',
    };
  }

  function buildRetryOutTransition(check: RegisteredCheck, source: number) {
    const readVerdict = buildOutputCheck(check);
    return {
      actions: machineSetup.assign(({ context }) => ({
        remaining: context.remaining - 1,
      })),
      guard: (args: DoneArgs) =>
        !readVerdict(args).success && args.context.remaining > 0,
      reenter: true,
      target: stateKey(source),
    };
  }

  const steps = graph.steps.map(
    ({ checks, continuation, invalidOut }, source) => {
      const ordinary =
        'path' in continuation
          ? buildBranchTransitions(continuation, source)
          : [buildDoneTransition(continuation, source)];
      const onDone = checks.out
        ? [
            buildRetryOutTransition(checks.out, source),
            buildInvalidOutTransition(checks.out, invalidOut, source),
            ...ordinary,
          ]
        : ordinary;
      return [
        stateKey(source),
        machineSetup.createStateConfig({
          invoke: {
            input: ({ context }) => context,
            onDone,
            src: stateKey(source),
          },
        }),
      ] as const;
    },
  );
  const machine = machineSetup.createMachine({
    context: ({ input }) => input,
    initial: {
      actions: machineSetup.assign(({ context }) =>
        enterTarget(
          graph.entry,
          transferEdge(graph.entry, context.slot, context.run),
        ),
      ),
      target: stateKey(graph.entry.target),
    },
    output: readSlot,
    states: {
      ...Object.fromEntries(steps),
      final: { type: 'final' },
    },
  });

  return (input: In) =>
    new Promise<Awaited<Out>>((resolve, reject) => {
      const run: RunState = {};
      let stop: (() => void) | undefined;
      let failed = false;

      function onError(cause: unknown) {
        if (failed) return;
        failed = true;
        run.failure ??= { reason: new PipeEngineError('start', cause) };
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- start() отдаёт исходную причину, она бывает не Error
        reject(run.failure.reason);
        try {
          stop?.();
        } catch {
          // Сбой остановки не заменяет уже зарегистрированный отказ.
        }
      }

      try {
        const actor = createActor(machine, {
          input: { remaining: 0, run, slot: input },
        });
        stop = () => {
          actor.stop();
        };
        let starting = true;
        let completed = false;

        function complete() {
          if (failed) return;
          let output: unknown;
          try {
            output = actor.getSnapshot().output;
          } catch (cause) {
            onError(cause);
            return;
          }
          resolve(output as Awaited<Out> | PromiseLike<Awaited<Out>>);
        }

        actor.subscribe({
          complete() {
            if (starting) completed = true;
            else complete();
          },
          error: onError,
        });
        if (failed) return;
        actor.start();
        starting = false;
        if (completed) complete();
      } catch (cause) {
        onError(cause);
      }
    });
}

function abortTransition(): never {
  throw new Error('Pipeline transition aborted');
}

function applyMappers(
  mappers: readonly Operation[],
  value: unknown,
  run: RunState,
) {
  for (const map of mappers) {
    if (run.failure) abortTransition();
    try {
      value = map(value as never);
    } catch (reason) {
      failTransition(run, reason);
    }
  }
  if (run.failure) abortTransition();
  return value;
}

function buildGuard(
  segments: readonly string[],
  { literal, predicates }: Branching['arms'][number],
  readInput: (args: DoneArgs) => unknown,
) {
  return (args: DoneArgs) => {
    const { run } = args.context;
    if (run.failure) abortTransition();
    const value = readInput(args);
    try {
      if (readPath(segments, value) !== literal) return false;
      for (const predicate of predicates) {
        if (!predicate(value as never)) return false;
      }
      return true;
    } catch (reason) {
      return failTransition(run, reason);
    }
  };
}

function buildOutputCheck(check: RegisteredCheck) {
  return ({ context: { run }, event }: DoneArgs) => {
    if (run.failure) abortTransition();
    if (run.outputVerdict?.event === event) return run.outputVerdict.verdict;
    try {
      const verdict = runCheck(check, event.output, (reason) => {
        run.failure ??= { reason };
      });
      run.outputVerdict = { event, verdict };
      return verdict;
    } catch (reason) {
      return failTransition(run, reason);
    }
  };
}

function failTransition(run: RunState, reason: unknown): never {
  run.failure ??= { reason };
  // XState читает message исключения из гварда; исходная причина остаётся в прогоне.
  abortTransition();
}

function readPath(segments: readonly string[], value: unknown) {
  for (const key of segments) {
    if (
      value === null ||
      (typeof value !== 'object' && typeof value !== 'function')
    )
      return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function readSlot({ context }: { context: SlotContext }) {
  return context.slot;
}

function runAction(
  action: Operation,
  check: RegisteredCheck | undefined,
  { run, slot }: SlotContext,
) {
  const result = (async () => {
    if (run.failure) abortTransition();
    try {
      if (check) {
        const verdict = runCheck(check, slot, (reason) => {
          run.failure ??= { reason };
        });
        if (!verdict.success)
          throw new PipeValidationError('in', verdict.diagnostics);
      }
      return await action(slot as never);
    } catch (reason) {
      run.failure ??= { reason };
      throw reason;
    }
  })();
  // Подписка на тот же промис ловит отказ при повторном разрешении результата.
  void result.catch((reason: unknown) => {
    run.failure ??= { reason };
  });
  return result;
}

function stateKey(target: Edge['target']) {
  return typeof target === 'number' ? `step-${target}` : 'final';
}

function transferEdge(
  { mappers, target }: Edge,
  input: unknown,
  run: RunState,
) {
  const value = applyMappers(mappers, input, run);
  if (target === 'fail') failTransition(run, new PipeFailure(value));
  return value;
}
