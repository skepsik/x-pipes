import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { assign, createActor, fromPromise, setup, toPromise } from 'xstate'

function keys(snapshot) {
  return Object.keys(snapshot).sort()
}

function childOf(snapshot) {
  return Object.values(snapshot.children)[0]
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function uncaughtAfterReturn(body) {
  const source = `
    import { assign, createActor, fromPromise, setup } from 'xstate'
    const err = { name: 'probe' }
    ${body}
    console.log('returned')
    await new Promise((resolve) => setTimeout(resolve, 50))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    encoding: 'utf8',
  })
  assert.equal(result.stdout.includes('returned'), true)
  assert.equal(result.status === 0, false)
  assert.equal(result.stderr.includes("name: 'probe'"), true)
}

test('Пока шаг идёт, разное продолжение даёт один и тот же снимок', async () => {
  let calls = 0
  const machine = (goal) =>
    setup({
      actors: {
        step: fromPromise(async ({ input }) => {
          calls += 1
          await new Promise(() => {})
          return input
        }),
      },
    }).createMachine({
      context: { slot: { n: 1 } },
      initial: 'step',
      states: {
        step: {
          invoke: {
            src: 'step',
            input: ({ context }) => context.slot,
            onDone: { target: goal, actions: assign({ slot: ({ event }) => event.output }) },
          },
        },
        left: { type: 'final' },
        right: { type: 'final' },
      },
    })

  const left = createActor(machine('left'))
  const right = createActor(machine('right'))
  left.subscribe({ error() {} })
  right.subscribe({ error() {} })
  left.start()
  right.start()
  await flush()

  const a = left.getPersistedSnapshot()
  const b = right.getPersistedSnapshot()
  assert.deepEqual(keys(a), ['children', 'context', 'error', 'historyValue', 'output', 'status', 'value'])
  assert.equal(a.status, 'active')
  assert.deepEqual(a.value, b.value)
  assert.deepEqual(a.context.slot, b.context.slot)
  assert.equal(childOf(a).snapshot.status, 'active')
  assert.equal(typeof childOf(a).src, 'string')
  assert.equal(JSON.stringify(a).includes('left'), false)
  assert.equal(JSON.stringify(b).includes('right'), false)

  const foreign = createActor(machine('right'), { snapshot: a })
  foreign.subscribe({ error() {} })
  const before = calls
  foreign.start()
  await flush()
  assert.equal(calls > before, true)
  assert.equal(left.getSnapshot().value, 'step')
})

test('Снимок done и error принимается чужой машиной до start', async () => {
  const err = { name: 'saved' }
  let calls = 0
  const machine = (mode) =>
    setup({
      actors: {
        step: fromPromise(async () => {
          calls += 1
          if (mode === 'error') throw err
          return { n: 1 }
        }),
      },
    }).createMachine({
      context: { slot: 0 },
      initial: 'step',
      output: ({ context }) => context.slot,
      states: {
        step: {
          invoke: {
            src: 'step',
            onDone: {
              target: 'end',
              actions: assign({ slot: ({ event }) => event.output }),
            },
          },
        },
        end: { type: 'final' },
      },
    })

  const doneActor = createActor(machine('done'))
  doneActor.subscribe({ error() {} })
  doneActor.start()
  await flush()
  const doneSnap = doneActor.getPersistedSnapshot()

  const errorActor = createActor(machine('error'))
  errorActor.subscribe({ error() {} })
  errorActor.start()
  await flush()
  const errorSnap = errorActor.getPersistedSnapshot()

  calls = 0
  const restoredDone = createActor(machine('done'), { snapshot: doneSnap })
  const restoredError = createActor(machine('error'), { snapshot: errorSnap })
  restoredDone.subscribe({ error() {} })
  restoredError.subscribe({ error() {} })
  assert.equal(restoredDone.getSnapshot().status, 'done')
  assert.equal(restoredDone.getSnapshot().output, doneActor.getSnapshot().output)
  assert.equal(restoredError.getSnapshot().status, 'error')
  assert.equal(restoredError.getSnapshot().error, err)
  restoredDone.start()
  restoredError.start()
  await flush()
  assert.equal(calls, 0)
})

test('Пока fromPromise не завершился, восстановление вызывает его снова', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let calls = 0
  const machine = setup({
    actors: {
      step: fromPromise(async ({ input }) => {
        calls += 1
        await gate
        return input
      }),
    },
  }).createMachine({
    context: { slot: { n: 1 } },
    initial: 'step',
    states: {
      step: {
        invoke: {
          src: 'step',
          input: ({ context }) => context.slot,
          onDone: { target: 'end', actions: assign({ slot: ({ event }) => event.output }) },
        },
      },
      end: { type: 'final' },
    },
  })

  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  await flush()
  const snapshot = actor.getPersistedSnapshot()
  assert.equal(snapshot.context.slot, snapshot.children[Object.keys(snapshot.children)[0]].snapshot.input)

  snapshot.context.slot.seen = true
  const again = createActor(machine, { snapshot })
  again.subscribe({ error() {} })
  again.start()
  await flush()
  assert.equal(calls, 2)

  const replaced = actor.getPersistedSnapshot()
  replaced.context.slot = { n: 9 }
  const third = createActor(machine, { snapshot: replaced })
  third.subscribe({ error() {} })
  third.start()
  await flush()
  release()
  await flush()
  assert.equal(third.getSnapshot().context.slot.n, 1)
})

test('Синхронный возврат не обходит invoke до микрозадачи onDone', async () => {
  let calls = 0
  const machine = setup({
    actors: {
      step: fromPromise(({ input }) => {
        calls += 1
        return Promise.resolve(input + 1)
      }),
    },
  }).createMachine({
    context: { slot: 1 },
    initial: 'step',
    states: {
      step: {
        invoke: {
          src: 'step',
          input: ({ context }) => context.slot,
          onDone: { target: 'end', actions: assign({ slot: ({ event }) => event.output }) },
        },
      },
      end: { type: 'final' },
    },
  })

  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  const mid = actor.getPersistedSnapshot()
  assert.equal(calls, 1)
  assert.equal(actor.getSnapshot().value, 'step')
  assert.equal(childOf(mid).snapshot.status, 'active')
  assert.equal(mid.context.slot, 1)

  const restored = createActor(machine, { snapshot: mid })
  restored.subscribe({ error() {} })
  restored.start()
  assert.equal(calls, 2)
  assert.equal(restored.getSnapshot().value, 'step')
  await flush()
  assert.equal(actor.getSnapshot().status, 'done')
})

test('После onDone завершённый шаг не вызывается, активный следующий вызывается', async () => {
  const calls = []
  const machine = setup({
    actors: {
      first: fromPromise(async ({ input }) => {
        calls.push(['first', input])
        return input + 1
      }),
      second: fromPromise(async ({ input }) => {
        calls.push(['second', input.n])
        await new Promise(() => {})
        return input
      }),
    },
  }).createMachine({
    context: { slot: { n: 1 } },
    initial: 'first',
    states: {
      first: {
        invoke: {
          src: 'first',
          input: ({ context }) => context.slot.n,
          onDone: {
            target: 'second',
            actions: assign({ slot: ({ context, event }) => ({ ...context.slot, n: event.output }) }),
          },
        },
      },
      second: {
        invoke: {
          src: 'second',
          input: ({ context }) => context.slot,
          onDone: { target: 'end' },
        },
      },
      end: { type: 'final' },
    },
  })

  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  await flush()
  const snapshot = actor.getPersistedSnapshot()
  const before = calls.length
  const restored = createActor(machine, { snapshot })
  restored.subscribe({ error() {} })
  restored.start()
  await flush()
  assert.equal(calls.slice(before).some(([name]) => name === 'first'), false)
  assert.deepEqual(calls.at(-1), ['second', 2])
  assert.equal(actor.getSnapshot().status, 'active')
  assert.equal(restored.getPersistedSnapshot().context, snapshot.context)
})

test('output финального состояния не становится выходом машины', async () => {
  let called = 0
  const machine = setup({}).createMachine({
    initial: 'end',
    states: {
      end: {
        type: 'final',
        output: () => {
          called += 1
          return 7
        },
      },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  assert.equal(actor.getSnapshot().status, 'done')
  assert.equal(actor.getSnapshot().output, undefined)
  assert.equal(await toPromise(actor), undefined)
  assert.equal(called, 1)
})

test('output машины читает событие финала или контекст', async () => {
  const fromEvent = setup({}).createMachine({
    initial: 'end',
    output: ({ event }) => event.output,
    states: {
      end: { type: 'final', output: () => 7 },
    },
  })
  const fromContext = setup({}).createMachine({
    context: { slot: 3 },
    initial: 'end',
    output: ({ context }) => context.slot,
    states: { end: { type: 'final' } },
  })
  const eventActor = createActor(fromEvent)
  const contextActor = createActor(fromContext)
  eventActor.subscribe({ error() {} })
  contextActor.subscribe({ error() {} })
  eventActor.start()
  contextActor.start()
  assert.equal(eventActor.getSnapshot().output, 7)
  assert.equal(contextActor.getSnapshot().output, 3)
})

test('Первое продолжение записывает слот до start и до шага', async () => {
  let calls = 0
  const machine = setup({
    actors: {
      step: fromPromise(async ({ input }) => {
        calls += 1
        return input
      }),
    },
  }).createMachine({
    context: { slot: 0 },
    initial: 'go',
    states: {
      go: {
        always: { target: 'step', actions: assign({ slot: () => 1 }) },
      },
      step: {
        invoke: {
          src: 'step',
          input: ({ context }) => context.slot,
          onDone: { target: 'end' },
        },
      },
      end: { type: 'final' },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  assert.equal(actor.getSnapshot().value, 'step')
  assert.equal(actor.getSnapshot().context.slot, 1)
  assert.equal(calls, 0)
  actor.start()
  await flush()
  assert.equal(calls, 1)
})

test('Бросок assign на первом переходе остаётся в снимке', async () => {
  const err = { name: 'assign' }
  let calls = 0
  const machine = setup({
    actors: { step: fromPromise(async () => { calls += 1 }) },
  }).createMachine({
    context: { slot: 1 },
    initial: 'go',
    states: {
      go: { always: { target: 'step', actions: assign({ slot: () => { throw err } }) } },
      step: { invoke: { src: 'step', onDone: { target: 'end' } } },
      end: { type: 'final' },
    },
  })
  const actor = createActor(machine)
  const during = []
  actor.subscribe({ error: (error) => { during.push(error) } })
  const ignored = []
  actor.on('*', () => { ignored.push('star') })
  actor.on('error', () => { ignored.push('error') })
  actor.on('xstate.error', () => { ignored.push('xstate.error') })
  assert.equal(actor.getSnapshot().status, 'error')
  assert.equal(actor.getSnapshot().error, err)
  assert.equal(actor.getPersistedSnapshot().error, err)
  assert.equal(calls, 0)
  assert.equal(Object.keys(actor.getSnapshot().children).length, 0)
  assert.equal(actor.getSnapshot().context.slot, 1)
  assert.equal(actor.start(), actor)
  assert.deepEqual(during, [err])
  assert.deepEqual(ignored, [])
  assert.equal(actor.getSnapshot().error, err)
})

test('Без подписчика бросок assign приходит как uncaughtException', () => {
  uncaughtAfterReturn(`
    const machine = setup({}).createMachine({
      context: { slot: 1 },
      initial: 'go',
      states: {
        go: { always: { target: 'end', actions: assign({ slot: () => { throw err } }) } },
        end: { type: 'final' },
      },
    })
    const actor = createActor(machine)
    if (actor.start() !== actor) throw new Error('actor')
  `)
})

test('Бросок fromPromise не выходит из start', async () => {
  const err = { name: 'step' }
  for (const src of [
    fromPromise(() => { throw err }),
    fromPromise(async () => { throw err }),
    fromPromise(() => Promise.reject(err)),
  ]) {
    const machine = setup({ actors: { step: src } }).createMachine({
      context: { slot: 1 },
      initial: 'step',
      states: {
        step: { invoke: { src: 'step', onDone: { target: 'end', actions: assign({ slot: ({ event }) => event.output }) } } },
        end: { type: 'final' },
      },
    })
    const seen = []
    const actor = createActor(machine)
    actor.subscribe({ error: (error) => { seen.push(error) } })
    actor.start()
    await flush()
    assert.equal(actor.getSnapshot().status, 'error')
    assert.equal(actor.getSnapshot().value, 'step')
    assert.equal(actor.getSnapshot().error, err)
    assert.equal(actor.getSnapshot().context.slot, 1)
    assert.equal(seen[0], err)
  }
})

test('Снимок done и error не повторяет шаг', async () => {
  const err = { name: 'saved' }
  let calls = 0
  const doneMachine = setup({
    actors: { step: fromPromise(async () => { calls += 1; return 7 }) },
  }).createMachine({
    context: { slot: 0 },
    initial: 'step',
    output: ({ context }) => context.slot,
    states: {
      step: {
        invoke: {
          src: 'step',
          onDone: { target: 'end', actions: assign({ slot: ({ event }) => event.output }) },
        },
      },
      end: { type: 'final', output: () => { calls += 1; return 1 } },
    },
  })
  const actor = createActor(doneMachine)
  actor.subscribe({ error() {} })
  actor.start()
  await flush()
  calls = 0
  const restored = createActor(doneMachine, { snapshot: actor.getPersistedSnapshot() })
  assert.equal(restored.getSnapshot().status, 'done')
  assert.equal(restored.getSnapshot().output, 7)
  restored.start()
  await flush()
  assert.equal(calls, 0)

  const errorMachine = setup({
    actors: { step: fromPromise(async () => { calls += 1; throw err }) },
  }).createMachine({
    initial: 'step',
    states: { step: { invoke: { src: 'step', onDone: { target: 'end' } } }, end: { type: 'final' } },
  })
  const failed = createActor(errorMachine)
  failed.subscribe({ error() {} })
  failed.start()
  await flush()
  calls = 0
  const restoredError = createActor(errorMachine, { snapshot: failed.getPersistedSnapshot() })
  restoredError.subscribe({ error() {} })
  assert.equal(restoredError.getSnapshot().error, err)
  restoredError.start()
  await flush()
  assert.equal(calls, 0)
})

test('Саморебро onDone с reenter вызывает шаг со слотом перехода', async () => {
  const calls = []
  const machine = setup({
    actors: {
      step: fromPromise(async ({ input }) => {
        calls.push(input)
        return input + 1
      }),
    },
  }).createMachine({
    context: { slot: 1 },
    initial: 'p',
    output: ({ context }) => context.slot,
    states: {
      p: {
        invoke: {
          src: 'step',
          input: ({ context }) => context.slot,
          onDone: [
            {
              guard: ({ event }) => event.output < 3,
              target: 'p',
              reenter: true,
              actions: assign({ slot: ({ event }) => event.output }),
            },
            { target: 'end', actions: assign({ slot: ({ event }) => event.output }) },
          ],
        },
      },
      end: { type: 'final' },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  await flush()
  assert.deepEqual(calls, [1, 2])
  assert.equal(actor.getSnapshot().status, 'done')
  assert.equal(actor.getSnapshot().output, 3)
})

test('Без reenter второй вызов шага не происходит', async () => {
  const calls = []
  const machine = setup({
    actors: {
      step: fromPromise(async ({ input }) => {
        calls.push(input)
        return input + 1
      }),
    },
  }).createMachine({
    context: { slot: 1 },
    initial: 'p',
    states: {
      p: {
        invoke: {
          src: 'step',
          input: ({ context }) => context.slot,
          onDone: {
            target: 'p',
            actions: assign({ slot: ({ event }) => event.output }),
          },
        },
      },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  await flush()
  assert.deepEqual(calls, [1])
  assert.equal(actor.getSnapshot().context.slot, 2)
  assert.equal(actor.getSnapshot().value, 'p')
})

test('entry с always reenter не растит стек и не пускает микрозадачу между вызовами', () => {
  const seen = []
  const depths = []
  let micro = false
  const machine = setup({}).createMachine({
    context: { slot: 1 },
    initial: 'p',
    states: {
      p: {
        entry: ({ context }) => {
          seen.push(context.slot)
          depths.push(new Error().stack.split('\n').length)
        },
        always: {
          guard: ({ context }) => context.slot < 32,
          target: 'p',
          reenter: true,
          actions: assign({ slot: ({ context }) => context.slot + 1 }),
        },
      },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  assert.equal(actor.getSnapshot().context.slot > 1, true)
  queueMicrotask(() => { micro = true })
  actor.start()
  assert.equal(micro, false)
  assert.equal(seen[0], 1)
  assert.equal(seen[1], 2)
  assert.equal(seen.length, 32)
  assert.equal(depths[0], depths[1])
  assert.equal(depths[0], depths[31])
})

test('Возврат entry и event.output в always не попадают в слот', () => {
  let eventKeys = []
  const machine = setup({}).createMachine({
    context: { slot: 1 },
    initial: 'p',
    states: {
      p: {
        entry: () => 9,
        always: {
          target: 'end',
          actions: assign({
            slot: ({ event }) => {
              eventKeys = Object.keys(event).sort()
              return event.output
            },
          }),
        },
      },
      end: { type: 'final' },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  actor.start()
  assert.deepEqual(eventKeys, ['input', 'type'])
  assert.equal(actor.getSnapshot().context.slot, undefined)
})

test('Следующий assign на саморебре получает тот же объект', () => {
  const source = { n: 1 }
  let micro = false
  let entrySlot
  const machine = setup({}).createMachine({
    context: { slot: null },
    initial: 'p',
    output: ({ context }) => context.slot,
    states: {
      p: {
        always: {
          target: 'end',
          actions: [
            assign({ slot: () => source }),
            assign({ slot: ({ context }) => ({ inner: context.slot }) }),
          ],
        },
      },
      end: {
        type: 'final',
        entry: ({ context }) => { entrySlot = context.slot },
      },
    },
  })
  queueMicrotask(() => { micro = true })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  assert.equal(micro, false)
  assert.equal(actor.getSnapshot().status, 'done')
  assert.equal(actor.getSnapshot().output.inner, source)
  source.extra = true
  assert.equal(actor.getSnapshot().output.inner.extra, true)
  actor.start()
  assert.equal(entrySlot.inner, source)
  assert.equal(micro, false)
})

test('Бросок второго assign на саморебре отдаётся через snapshot.error', async () => {
  const err = { name: 'second' }
  const calls = []
  const machine = setup({}).createMachine({
    context: { slot: 1 },
    initial: 'p',
    states: {
      p: {
        always: [
          {
            guard: ({ context }) => context.slot < 3,
            target: 'p',
            reenter: true,
            actions: assign({
              slot: ({ context }) => {
                calls.push(context.slot)
                if (calls.length === 1) return 2
                throw err
              },
            }),
          },
          { target: 'end' },
        ],
      },
      end: { type: 'final' },
    },
  })
  const actor = createActor(machine)
  actor.subscribe({ error() {} })
  assert.deepEqual(calls, [1, 2])
  assert.equal(actor.getSnapshot().status, 'error')
  assert.equal(actor.getSnapshot().value, 'p')
  assert.equal(actor.getSnapshot().error, err)
  assert.equal(actor.getSnapshot().context.slot, 1)
  assert.doesNotThrow(() => actor.start())
})

test('Без подписчика бросок второго assign приходит как uncaughtException', () => {
  uncaughtAfterReturn(`
    const machine = setup({}).createMachine({
      context: { slot: 1 },
      initial: 'p',
      states: {
        p: {
          always: [
            {
              guard: ({ context }) => context.slot < 3,
              target: 'p',
              reenter: true,
              actions: assign({
                slot: ({ context }) => {
                  if (context.slot === 1) return 2
                  throw err
                },
              }),
            },
            { target: 'end' },
          ],
        },
        end: { type: 'final' },
      },
    })
    const actor = createActor(machine)
    actor.start()
  `)
})

test('Промис в слоте assign остаётся тем же объектом', async () => {
  const fulfilled = Promise.resolve(7)
  let pendingRelease
  const pending = new Promise((resolve) => { pendingRelease = resolve })
  const rejected = Promise.reject(new Error('no'))
  rejected.catch(() => {})
  const thenable = { then(resolve) { resolve(7) } }
  for (const value of [fulfilled, pending, rejected, thenable]) {
    let thenCalls = 0
    const tracked = value
    if (typeof tracked.then === 'function' && tracked !== thenable) {
      const inner = tracked.then.bind(tracked)
      tracked.then = (...args) => {
        thenCalls += 1
        return inner(...args)
      }
    }
    const machine = setup({}).createMachine({
      context: { slot: null },
      initial: 'p',
      output: ({ context }) => context.slot,
      states: {
        p: { always: { target: 'end', actions: assign({ slot: () => tracked }) } },
        end: { type: 'final' },
      },
    })
    const actor = createActor(machine)
    actor.subscribe({ error() {} })
    assert.equal(actor.getSnapshot().status, 'done')
    assert.equal(actor.getSnapshot().error, undefined)
    assert.equal(actor.getSnapshot().output, tracked)
    actor.start()
    assert.equal(thenCalls, 0)
    if (value === pending) {
      let settled = false
      const waiting = toPromise(actor).then(() => { settled = true })
      await flush()
      assert.equal(settled, false)
      pendingRelease(7)
      await waiting
    } else if (value === rejected) {
      await assert.rejects(toPromise(actor))
    } else {
      assert.equal(await toPromise(actor), 7)
    }
    assert.equal(actor.getSnapshot().output, tracked)
  }
})

test('Бросок второго entry не выходит из start', async () => {
  const err = { name: 'entry' }
  let n = 0
  const machine = setup({}).createMachine({
    initial: 'p',
    states: {
      p: {
        entry: () => {
          n += 1
          if (n === 2) throw err
        },
        always: {
          guard: () => n < 2,
          target: 'p',
          reenter: true,
        },
      },
    },
  })
  const actor = createActor(machine)
  const during = []
  actor.subscribe({ error: (error) => { during.push(error) } })
  assert.doesNotThrow(() => actor.start())
  assert.equal(actor.getSnapshot().status, 'error')
  assert.equal(actor.getSnapshot().error, err)
  assert.equal(during[0], err)
})

test('Без подписчика бросок второго entry приходит как uncaughtException', () => {
  uncaughtAfterReturn(`
    let n = 0
    const machine = setup({}).createMachine({
      initial: 'p',
      states: {
        p: {
          entry: () => {
            n += 1
            if (n === 2) throw err
          },
          always: { guard: () => n < 2, target: 'p', reenter: true },
        },
      },
    })
    createActor(machine).start()
  `)
})

test('Цепочка always сохраняет возврат и бросок map', async () => {
  const promise = Promise.resolve(7)
  let thenCalls = 0
  const inner = promise.then.bind(promise)
  promise.then = (...args) => {
    thenCalls += 1
    return inner(...args)
  }
  const bomb = { name: 'map' }

  function chain(value, mapThrows) {
    const seen = []
    const machine = setup({}).createMachine({
      context: { slot: 0 },
      initial: 'a',
      output: ({ context }) => context.slot,
      states: {
        a: { always: { target: 'b', actions: assign({ slot: () => value }) } },
        b: {
          always: {
            target: 'end',
            actions: [
              assign({
                slot: ({ context }) => {
                  seen.push(context.slot)
                  return context.slot
                },
              }),
              assign({
                slot: ({ context }) => {
                  seen.push(context.slot)
                  if (mapThrows) throw bomb
                  return context.slot
                },
              }),
            ],
          },
        },
        end: { type: 'final' },
      },
    })
    return { machine, seen }
  }

  const ok = chain(promise, false)
  const actor = createActor(ok.machine)
  actor.subscribe({ error() {} })
  actor.start()
  assert.equal(ok.seen[0], promise)
  assert.equal(ok.seen[1], promise)
  assert.equal(actor.getSnapshot().output, promise)
  assert.equal(thenCalls, 0)

  const values = [ { n: 1 }, [1], new Date(0), new Map(), new Set(), function f() {}, { then(resolve) { resolve(1) } }, null, undefined, 7, 'ok', NaN ]
  for (const value of values) {
    const sample = chain(value, false)
    const run = createActor(sample.machine)
    run.subscribe({ error() {} })
    run.start()
    assert.equal(Object.is(sample.seen[0], value), true)
    assert.equal(Object.is(sample.seen[1], value), true)
    assert.equal(Object.is(run.getSnapshot().output, value), true)
  }

  const bad = chain(promise, true)
  const failed = createActor(bad.machine)
  failed.subscribe({ error() {} })
  assert.equal(bad.seen[0], promise)
  assert.throws(() => { if (failed.getSnapshot().status === 'error') throw failed.getSnapshot().error }, (error) => error === bomb)
})
