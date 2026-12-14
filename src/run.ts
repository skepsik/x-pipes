import { createActor, fromPromise, setup } from 'xstate'
import type { CompiledGraph, Edge } from './types.js'

type SlotContext = { slot: unknown }

function stateKey(target: Edge['target']) {
  return target === 'final' ? target : `step-${target}`
}

function mapValue({ mappers }: Edge, value: unknown) {
  for (const map of mappers) value = map(value as never)
  return value
}

function readSlot({ context }: { context: SlotContext }) {
  return context.slot
}

export function buildStart<In, Out>(graph: CompiledGraph) {
  const actors = Object.fromEntries(graph.steps.map(({ action }, key) => [
    stateKey(key),
    fromPromise(async ({ input }) => await action(input as never)),
  ] as const))
  const machineSetup = setup({
    types: {} as { context: SlotContext; input: unknown },
    actors,
  })
  const steps = graph.steps.map(({ edge }, source) => [
    stateKey(source),
    machineSetup.createStateConfig({
      invoke: {
        src: stateKey(source),
        input: readSlot,
        onDone: {
          target: stateKey(edge.target),
          reenter: edge.target === source,
          actions: machineSetup.assign(({ event }) => ({ slot: mapValue(edge, event.output) })),
        },
      },
    }),
  ] as const)
  const machine = machineSetup.createMachine({
    context: ({ input }) => ({ slot: input }),
    initial: {
      target: stateKey(graph.entry.target),
      actions: machineSetup.assign(({ context }) => ({ slot: mapValue(graph.entry, context.slot) })),
    },
    states: {
      ...Object.fromEntries(steps),
      final: { type: 'final' },
    },
    output: readSlot,
  })

  return (input: In) => new Promise<Awaited<Out>>((resolve, reject) => {
    const actor = createActor(machine, { input })
    actor.subscribe({
      // Промис сам разрешает сырое значение из слота, в том числе thenable.
      complete: () => resolve(actor.getSnapshot().output as Awaited<Out> | PromiseLike<Awaited<Out>>),
      error: reject,
    })
    actor.start()
  })
}
