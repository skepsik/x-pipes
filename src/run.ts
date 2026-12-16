import { createActor, fromPromise, setup } from 'xstate'
import { PipeEngineError, PipeFailure, PipeRoutingError } from './errors.js'
import type { Branching, CompiledGraph, Edge, Operation } from './types.js'

type DoneEvent = { type: string; output?: unknown }
type RunState = {
  failure?: { reason: unknown }
  branchInput?: { event: DoneEvent; value: unknown }
}
type SlotContext = { slot: unknown; run: RunState }
type DoneArgs = { context: SlotContext; event: DoneEvent }

function stateKey(target: Edge['target']) {
  return typeof target === 'number' ? `step-${target}` : 'final'
}

function abortTransition(): never {
  throw new Error('Pipeline transition aborted')
}

function failTransition(run: RunState, reason: unknown): never {
  run.failure ??= { reason }
  // XState читает message исключения из гварда; исходная причина остаётся в прогоне.
  abortTransition()
}

function applyMappers(mappers: readonly Operation[], value: unknown, run: RunState) {
  for (const map of mappers) {
    if (run.failure) abortTransition()
    try {
      value = map(value as never)
    } catch (reason) {
      failTransition(run, reason)
    }
  }
  if (run.failure) abortTransition()
  return value
}

function transferEdge({ mappers, target }: Edge, input: unknown, run: RunState) {
  const value = applyMappers(mappers, input, run)
  if (target === 'fail') failTransition(run, new PipeFailure(value))
  return value
}

function readPath(segments: readonly string[], value: unknown) {
  for (const key of segments) {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

function buildGuard(
  segments: readonly string[],
  { literal, predicates }: Branching['arms'][number],
  readInput: (args: DoneArgs) => unknown,
) {
  return (args: DoneArgs) => {
    const { run } = args.context
    if (run.failure) abortTransition()
    const value = readInput(args)
    try {
      if (readPath(segments, value) !== literal) return false
      for (const predicate of predicates) {
        if (!predicate(value as never)) return false
      }
      return true
    } catch (reason) {
      return failTransition(run, reason)
    }
  }
}

function runAction(action: Operation, { slot, run }: SlotContext) {
  const result = (async () => {
    if (run.failure) abortTransition()
    try {
      return await action(slot as never)
    } catch (reason) {
      run.failure ??= { reason }
      throw reason
    }
  })()
  // Подписка на тот же промис ловит отказ при повторном разрешении результата.
  void result.catch((reason: unknown) => { run.failure ??= { reason } })
  return result
}

function readSlot({ context }: { context: SlotContext }) {
  return context.slot
}

export function buildStart<In, Out>(graph: CompiledGraph) {
  const actors = Object.fromEntries(graph.steps.map(({ action }, key) => [
    stateKey(key),
    fromPromise(({ input }: { input: SlotContext }) => runAction(action, input)),
  ] as const))
  const machineSetup = setup({
    types: {} as { context: SlotContext; input: SlotContext },
    actors,
  })

  function buildDoneTransition(edge: Edge, source: number, readInput = ({ event }: DoneArgs) => event.output) {
    return {
      target: stateKey(edge.target),
      reenter: edge.target === source,
      actions: machineSetup.assign((args) => ({
        slot: transferEdge(edge, readInput(args), args.context.run),
      })),
    }
  }

  function buildBranchTransitions(branch: Branching, source: number) {
    function readInput({ context: { run }, event }: DoneArgs) {
      if (branch.mappers.length === 0) return event.output
      if (run.branchInput?.event === event) return run.branchInput.value
      const value = applyMappers(branch.mappers, event.output, run)
      run.branchInput = { event, value }
      return value
    }

    function takeInput(args: DoneArgs) {
      const value = readInput(args)
      delete args.context.run.branchInput
      return value
    }

    const fallback = branch.fallback === 'exhaustive'
      ? {
          target: 'final',
          actions: machineSetup.assign(({ context: { run } }) => {
            delete run.branchInput
            return failTransition(run, new PipeRoutingError(branch.path))
          }),
        }
      : buildDoneTransition(branch.fallback, source, takeInput)
    return [
      ...branch.arms.map(arm => ({
        ...buildDoneTransition(arm.edge, source, takeInput),
        guard: buildGuard(branch.segments, arm, readInput),
      })),
      fallback,
    ]
  }

  const steps = graph.steps.map(({ continuation }, source) => [
    stateKey(source),
    machineSetup.createStateConfig({
      invoke: {
        src: stateKey(source),
        input: ({ context }) => context,
        onDone: 'path' in continuation
          ? buildBranchTransitions(continuation, source)
          : buildDoneTransition(continuation, source),
      },
    }),
  ] as const)
  const machine = machineSetup.createMachine({
    context: ({ input }) => input,
    initial: {
      target: stateKey(graph.entry.target),
      actions: machineSetup.assign(({ context }) => ({
        slot: transferEdge(graph.entry, context.slot, context.run),
      })),
    },
    states: {
      ...Object.fromEntries(steps),
      final: { type: 'final' },
    },
    output: readSlot,
  })

  return (input: In) => new Promise<Awaited<Out>>((resolve, reject) => {
    const run: RunState = {}
    let stop: (() => void) | undefined
    let failed = false

    function onError(cause: unknown) {
      if (failed) return
      failed = true
      run.failure ??= { reason: new PipeEngineError('start', cause) }
      reject(run.failure.reason)
      try {
        stop?.()
      } catch {
        // Сбой остановки не заменяет уже зарегистрированный отказ.
      }
    }

    try {
      const actor = createActor(machine, { input: { slot: input, run } })
      stop = () => { actor.stop() }
      let starting = true
      let completed = false

      function complete() {
        if (failed) return
        let output: unknown
        try {
          output = actor.getSnapshot().output
        } catch (cause) {
          onError(cause)
          return
        }
        resolve(output as Awaited<Out> | PromiseLike<Awaited<Out>>)
      }

      actor.subscribe({
        complete() {
          if (starting) completed = true
          else complete()
        },
        error: onError,
      })
      if (failed) return
      actor.start()
      starting = false
      if (completed) complete()
    } catch (cause) {
      onError(cause)
    }
  })
}
