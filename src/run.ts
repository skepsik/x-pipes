import { createActor, fromPromise, setup } from 'xstate'
import { PipeEngineError, PipeFailure } from './errors.js'
import type { CompiledGraph, Edge, Operation } from './types.js'

type RunState = { failure?: { reason: unknown } }
type SlotContext = { slot: unknown; run: RunState }

function stateKey(target: Edge['target']) {
  return typeof target === 'number' ? `step-${target}` : 'final'
}

function abortTransition(): never {
  throw new Error('Pipeline transition aborted')
}

function transferEdge({ mappers, target }: Edge, value: unknown, run: RunState) {
  for (const map of mappers) {
    if (run.failure) abortTransition()
    try {
      value = map(value as never)
    } catch (reason) {
      run.failure ??= { reason }
      abortTransition()
    }
  }
  if (run.failure) abortTransition()
  if (target === 'fail') {
    run.failure = { reason: new PipeFailure(value) }
    abortTransition()
  }
  return value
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
  const steps = graph.steps.map(({ edge }, source) => [
    stateKey(source),
    machineSetup.createStateConfig({
      invoke: {
        src: stateKey(source),
        input: ({ context }) => context,
        onDone: {
          target: stateKey(edge.target),
          reenter: edge.target === source,
          actions: machineSetup.assign(({ context, event }) => ({
            slot: transferEdge(edge, event.output, context.run),
          })),
        },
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
