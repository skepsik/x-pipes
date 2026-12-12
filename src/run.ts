import { createActor, fromPromise, setup } from 'xstate'
import type { CompiledGraph, Edge } from './types.js'

type SlotContext = { slot: unknown }

function stateKey(target: Edge['target']) {
  return target === 'final' ? target : `step-${target}`
}

function mapValue({ map }: Edge, value: unknown) {
  return map === undefined ? value : map(value as never)
}

function readSlot({ context }: { context: SlotContext }) {
  return context.slot
}

function waitForStep(value: unknown) {
  const result = Promise.resolve(value)
  if (result !== value || !Object.hasOwn(result, 'then')) return result
  return (async () => await result)()
}

export function buildStart<In, Out>(graph: CompiledGraph) {
  const actors = Object.fromEntries(graph.steps.map(({ step }, key) => [
    stateKey(key),
    fromPromise(({ input }) => waitForStep(step(input as never))),
  ] as const))
  const machineSetup = setup({
    types: {} as { context: SlotContext; input: unknown },
    actors,
  })
  const steps = graph.steps.map(({ step, edge }, source) => [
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
      [graph.final]: { type: 'final' },
    },
    output: readSlot,
  })

  return async (input: In): Promise<Awaited<Out>> => {
    const actor = createActor(machine, { input })
    await new Promise<void>((resolve, reject) => {
      actor.subscribe({ complete: () => resolve(), error: reject })
      actor.start()
    })
    return await (actor.getSnapshot().output as Out)
  }
}

export function buildSyncStart<In, Out>(graph: CompiledGraph) {
  const machineSetup = setup({
    types: {} as { context: SlotContext; input: unknown },
  })
  const steps = graph.steps.map(({ step, edge }, source) => [
    stateKey(source),
    machineSetup.createStateConfig({
      always: {
        target: stateKey(edge.target),
        reenter: edge.target === source,
        actions: machineSetup.assign(({ context }) => ({
          slot: mapValue(edge, step(context.slot as never)),
        })),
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
      [graph.final]: { type: 'final' },
    },
    output: readSlot,
  })

  return (input: In) => {
    const actor = createActor(machine, { input })
    // Ошибку передаём вызывающему из снимка, а не через глобальный обработчик XState.
    actor.subscribe({ error: () => {} })
    actor.start()
    const snapshot = actor.getSnapshot()
    if (snapshot.status === 'error') throw snapshot.error
    return snapshot.output as Out
  }
}
