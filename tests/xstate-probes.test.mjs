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
    let returned = false
    process.on('uncaughtException', (error) => {
      if (returned && error === err) {
        console.log('seen')
        process.exit(0)
      }
      console.error('bad')
      process.exit(1)
    })
    ${body}
    console.log('returned')
    returned = true
    await new Promise((resolve) => setTimeout(resolve, 50))
    console.error('no uncaught')
    process.exit(1)
  `
  const env = { ...process.env }
  delete env.NODE_CHANNEL_FD
  delete env.NODE_OPTIONS
  delete env.NODE_TEST_CONTEXT
  delete env.VSCODE_INSPECTOR_OPTIONS
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    encoding: 'utf8',
    env,
  })
  assert.equal(result.stdout.includes('returned'), true)
  assert.equal(result.stdout.includes('seen'), true)
  assert.equal(result.status, 0)
}

test('Пока шаг идёт, две машины с разным продолжением дают снимок с ключами children, context, error, historyValue, output, status, value: статус active, value и слот совпадают, ребёнок active и его src — строка, целей left и right в снимке нет; чужая машина с этим снимком вызывает шаг снова, исходная остаётся в шаге', async () => {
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

test('Снимок done и error чужая машина принимает до start: done уже с тем же output, error уже с тем же объектом ошибки, start шаг не вызывает', async () => {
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

test('Пока fromPromise не завершился, вход ребёнка — тот же объект, что слот; поле, дописанное в слот после снимка, видно повторному вызову; подмена объекта слота ему не видна, он получает прежний вход', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let calls = 0
  const seenAtCall = []
  const machine = setup({
    actors: {
      step: fromPromise(async ({ input }) => {
        calls += 1
        seenAtCall.push(input.seen)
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
  assert.equal(seenAtCall[1], true)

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

test('Сразу после start синхронный возврат уже вызвал fromPromise, актор ещё в шаге, ребёнок active, слот ещё вход; снимок этого окна при восстановлении вызывает шаг снова и остаётся в шаге; после onDone исходный актор done', async () => {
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

test('После onDone восстановление не вызывает завершённый шаг и вызывает следующий со слотом перехода, исходный остаётся active, контекст восстановленного — тот же объект, что в снимке', async () => {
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

test('Сразу после восстановления контекст — тот же объект, что в снимке; поздний переход исходного ставит ему value second и слот { n: 2 }, восстановленный остаётся в first с прежним объектом контекста и слотом { n: 1 }', async () => {
  const gates = []
  const machine = setup({
    actors: {
      first: fromPromise(async ({ input }) => {
        await new Promise((resolve) => { gates.push(resolve) })
        return input + 1
      }),
      second: fromPromise(async () => {
        await new Promise(() => {})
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
            actions: assign({ slot: ({ event }) => ({ n: event.output }) }),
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

  const origin = createActor(machine)
  origin.subscribe({ error() {} })
  origin.start()
  await flush()
  const snapshot = origin.getPersistedSnapshot()
  const restored = createActor(machine, { snapshot })
  restored.subscribe({ error() {} })
  restored.start()
  await flush()
  const restoredContext = restored.getSnapshot().context
  assert.equal(restoredContext, snapshot.context)
  gates[0]()
  await flush()
  assert.equal(origin.getSnapshot().value, 'second')
  assert.deepEqual(origin.getSnapshot().context.slot, { n: 2 })
  assert.equal(restored.getSnapshot().value, 'first')
  assert.equal(restored.getSnapshot().context, restoredContext)
  assert.deepEqual(restored.getSnapshot().context.slot, { n: 1 })
})

test('output финального состояния не становится выходом машины: функция состояния вызывается один раз, статус done, snapshot.output и toPromise — undefined', async () => {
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

test('output машины из события финала получает output финального состояния и type xstate.done.state.(machine).end; output из контекста кладёт в snapshot.output свой возврат', async () => {
  const fromEvent = setup({}).createMachine({
    initial: 'end',
    output: ({ event }) => event,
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
  assert.equal(eventActor.getSnapshot().output.output, 7)
  assert.equal(eventActor.getSnapshot().output.type, 'xstate.done.state.(machine).end')
  assert.equal(contextActor.getSnapshot().output, 3)
})

test('Первое продолжение до start уже ставит value шага и записывает слот, fromPromise ещё не вызван; вызов шага происходит в start', async () => {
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

test('Бросок assign на первом переходе до start уже даёт status error, snapshot.error и persisted error — этот объект, шаг не вызван, детей нет, слот не перезаписан; start возвращает тот же актор, подписчик error получает этот объект, actor.on("*"), actor.on("error") и actor.on("xstate.error") не получают', async () => {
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

test('Без подписчика error бросок assign на первом переходе: start возвращает тот же актор, затем uncaughtException приходит с тем же объектом', () => {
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

test('Синхронный бросок, бросок из async и Promise.reject в fromPromise не выходят из start: статус error, состояние остаётся шагом, слот не перезаписан, подписчик error получает тот же объект', async () => {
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

test('Бросок assign на onDone даёт status error, value остаётся шагом, слот не перезаписан, snapshot.error и подписчик error — этот объект, toPromise отклоняется им же', async () => {
  const err = { name: 'ondone' }
  const machine = setup({
    actors: { step: fromPromise(async () => 7) },
  }).createMachine({
    context: { slot: 1 },
    initial: 'step',
    states: {
      step: {
        invoke: {
          src: 'step',
          onDone: { target: 'end', actions: assign({ slot: () => { throw err } }) },
        },
      },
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
  assert.equal(actor.getSnapshot().context.slot, 1)
  assert.equal(actor.getSnapshot().error, err)
  assert.equal(seen[0], err)
  await assert.rejects(toPromise(actor), (error) => error === err)
})

test('Без подписчика error бросок assign на onDone после возврата start приходит как uncaughtException с тем же объектом', () => {
  uncaughtAfterReturn(`
    const machine = setup({
      actors: { step: fromPromise(async () => 7) },
    }).createMachine({
      context: { slot: 1 },
      initial: 'step',
      states: {
        step: {
          invoke: {
            src: 'step',
            onDone: { target: 'end', actions: assign({ slot: () => { throw err } }) },
          },
        },
        end: { type: 'final' },
      },
    })
    createActor(machine).start()
  `)
})

test('Подписка error после start получает тот же объект, что snapshot.error, и uncaughtException после возврата start всё равно приходит с ним', () => {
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
    actor.start()
    const seen = []
    actor.subscribe({ error: (error) => { seen.push(error) } })
    if (seen[0] !== err) throw new Error('subscribe')
    if (actor.getSnapshot().error !== err) throw new Error('snapshot')
  `)
})

test('Снимок done до start уже done с записанным output, снимок error до start уже с тем же объектом ошибки; start не вызывает шаг и функцию output финального состояния', async () => {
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

test('onDone в то же состояние с reenter вызывает шаг со слотом перехода: входы 1, затем 2, затем done и output 3', async () => {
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

test('onDone в то же состояние без reenter вызывает шаг один раз со входом 1, слот становится 2, value остаётся тем же состоянием', async () => {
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

test('assign на always с reenter записывает слот ещё до start; в start entry видит 1, затем 2, тридцать два вызова, глубина стека первого, второго и последнего одна, микрозадача, поставленная до start, между entry не выполняется', () => {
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

test('Событие always — xstate.init с ключами input и type; запись event.output оставляет слот undefined, возврат entry в слот не попадает', () => {
  let eventKeys = []
  let eventType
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
              eventType = event.type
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
  assert.equal(eventType, 'xstate.init')
  assert.equal(actor.getSnapshot().context.slot, undefined)
})

test('Два assign на переходе в end выполняются в createActor: статус уже done, следующий assign получает тот же объект и кладёт его во внутреннее поле output; поле, дописанное в объект после этого, видно через output; entry в start видит тот же объект; микрозадача, поставленная до createActor, не выполняется до возврата start', () => {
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

test('Второй assign на саморебре с reenter видит 1, затем 2 и бросает: status error, value остаётся p, snapshot.error — этот объект, слот в снимке снова 1, start не бросает', async () => {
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

test('Без подписчика error бросок второго assign на саморебре после возврата start приходит как uncaughtException с тем же объектом', () => {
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

test('Выполненный промис, висящий промис, отклонённый промис и объект с then, записанные assign, остаются output: status done, snapshot.error пуст, then промиса createActor и start не вызывают; toPromise у выполненного и у объекта с then возвращает 7, у отклонённого отклоняется, у висящего не завершается до resolve, output остаётся исходным объектом', async () => {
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

test('Бросок второго entry не выходит из start: status error, snapshot.error и подписчик error — этот объект', async () => {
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

test('Без подписчика error бросок второго entry после возврата start приходит как uncaughtException с тем же объектом', () => {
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

test('Цепочка always a → b → end выполняет assign в createActor: промис доходит до b, до map и в output тем же объектом, then не вызывается; тот же Object.is для объекта, массива, Date, Map, Set, функции, объекта с then, null, undefined, числа, строки и NaN; если map бросает, b уже видел промис, createActor не бросает, snapshot.error — этот объект', async () => {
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

test('Цикл always без выхода с reenter: assign в createActor получает 7 и далее предыдущий результат до броска на 2-м, 17-м и 1000-м входах; статус error, snapshot.error и подписчик получают исходный объект, actor.start() не бросает и не повторяет шаг, микрозадача ещё не выполнена', () => {
  for (const limit of [2, 17, 1000]) {
    const reason = { limit }
    const inputs = []
    const machine = setup({}).createMachine({
      context: ({ input }) => ({ slot: input }),
      initial: 'p',
      states: {
        p: {
          always: {
            target: 'p',
            reenter: true,
            actions: assign({
              slot: ({ context }) => {
                inputs.push(context.slot)
                if (inputs.length === limit) throw reason
                return context.slot + 1
              },
            }),
          },
        },
      },
    })

    let microtaskRan = false
    queueMicrotask(() => { microtaskRan = true })
    const actor = createActor(machine, { input: 7 })
    assert.deepEqual(inputs, Array.from({ length: limit }, (_, i) => 7 + i))
    assert.equal(actor.getSnapshot().status, 'error')
    assert.equal(actor.getSnapshot().error, reason)

    let received
    actor.subscribe({ error: (error) => { received = error } })
    assert.doesNotThrow(() => actor.start())
    assert.equal(received, reason)
    assert.equal(inputs.length, limit)
    assert.equal(microtaskRan, false)
  }
})

for (const sync of [true, false]) {
  const mode = sync ? 'Синхронно' : 'Асинхронно'
  const transition = sync ? 'invoke.onDone после ActorLogic с начальным done' : 'invoke.onDone после fromPromise'
  const channel = sync
    ? 'из snapshot.error можно синхронно бросить тот же объект до микрозадачи'
    : 'toPromise отклоняется тем же объектом'

  for (const [edge, where, expected] of [
    ['initial', 'на первом ребре initial → A, ни A, ни B не вызваны', ['initial']],
    ['middle', 'на ' + transition + ' из A в B, A выполнено один раз, B не вызвано', ['initial', 'initial-next', 'A', 'middle']],
    ['final', 'на ' + transition + ' из B в финал, A и B выполнены по одному разу', ['initial', 'initial-next', 'A', 'middle', 'middle-next', 'B', 'final']],
  ]) {
    test(mode + ': map в assign бросает ' + where + '; следующие map и output не вызваны, actor.start() не бросает, статус error, snapshot.error и подписчик error получают исходный объект, ' + channel, async () => {
      const reason = { edge }
      const calls = []
      const step = (name, value) => {
        calls.push(name)
        return value + 1
      }
      const map = (name, value) => {
        calls.push(name)
        if (name === edge) throw reason
        return value
      }
      function next(name, target, read) {
        return {
          target,
          actions: [
            assign({ slot: (args) => map(name, read(args)) }),
            assign({ slot: ({ context }) => map(name + '-next', context.slot) }),
          ],
        }
      }
      function state(name, edgeName, target) {
        return {
          invoke: {
            src: probeLogic(sync, (input) => step(name, input)),
            input: ({ context }) => context.slot,
            onDone: next(edgeName, target, ({ event }) => event.output),
          },
        }
      }
      const machine = setup({}).createMachine({
        context: { slot: 0 },
        initial: next('initial', 'A', ({ context }) => context.slot),
        states: {
          A: state('A', 'middle', 'B'),
          B: state('B', 'final', 'end'),
          end: { type: 'final' },
        },
        output: () => { calls.push('output') },
      })

      let microtaskRan = false
      queueMicrotask(() => { microtaskRan = true })
      const actor = createActor(machine)
      let received
      actor.subscribe({ error: (error) => { received = error } })
      const result = sync ? undefined : toPromise(actor)
      assert.doesNotThrow(() => actor.start())
      if (sync) {
        assert.throws(() => {
          const snapshot = actor.getSnapshot()
          if (snapshot.status === 'error') throw snapshot.error
        }, (error) => error === reason)
        assert.equal(microtaskRan, false)
      } else {
        await assert.rejects(result, (error) => error === reason)
      }
      assert.equal(actor.getSnapshot().status, 'error')
      assert.equal(actor.getSnapshot().error, reason)
      assert.equal(received, reason)
      await flush()
      assert.deepEqual(calls, expected)
    })
  }
}

function fromSync(action) {
  return {
    getInitialSnapshot: (_, input) => ({
      status: 'done',
      output: action(input),
      error: undefined,
    }),
    transition: (snapshot) => snapshot,
    getPersistedSnapshot: (snapshot) => snapshot,
  }
}

function probeLogic(sync, action) {
  return sync ? fromSync(action) : fromPromise(async ({ input }) => await action(input))
}

function invokeProbe(sync, action, { repeat = () => false, map = (value) => value } = {}) {
  const write = assign({ slot: ({ event }) => map(event.output) })
  return setup({}).createMachine({
    context: ({ input = 0 }) => ({ slot: input }),
    initial: 'step',
    states: {
      step: {
        invoke: {
          src: probeLogic(sync, action),
          input: ({ context }) => context.slot,
          onDone: [
            { guard: ({ event }) => repeat(event.output), target: 'step', reenter: true, actions: write },
            { target: 'end', actions: write },
          ],
        },
      },
      end: { type: 'final' },
    },
    output: ({ context }) => context.slot,
  })
}

test('ActorLogic с начальным done: createActor вызывает первое действие один раз до actor.start(); invoke.onDone с reenter передаёт результат каждого assign следующему входу, все 10 000 вызовов завершаются со статусом done и output 10000 до возврата actor.start() и первой микрозадачи', () => {
  let calls = 0
  let maps = 0
  let microtaskRan = false
  queueMicrotask(() => { microtaskRan = true })
  const actor = createActor(invokeProbe(true, (input) => {
    assert.equal(input, calls)
    return ++calls
  }, {
    repeat: (output) => output < 10000,
    map: (output) => {
      assert.equal(output, ++maps)
      return output
    },
  }))
  assert.equal(calls, 1)
  assert.equal(maps, 0)
  assert.equal(actor.getSnapshot().status, 'active')
  actor.start()
  assert.equal(actor.getSnapshot().status, 'done')
  assert.equal(actor.getSnapshot().output, 10000)
  assert.equal(calls, 10000)
  assert.equal(maps, 10000)
  assert.equal(microtaskRan, false)
})

for (const [where, failure, inMap] of [
  ['getInitialSnapshot на первом входе', 1, false],
  ['getInitialSnapshot на 1000-м входе', 1000, false],
  ['маппер в assign на invoke.onDone при первом возврате', 1, true],
]) {
  const expectedMaps = inMap ? failure : failure - 1
  test('ActorLogic с начальным done: бросает ' + where + ', вызовов действия ' + failure + ', маппера ' + expectedMaps + '; повторные входы прекращаются, actor.start() возвращается без броска, к возврату статус error, snapshot.error и подписчик error получили исходный объект', () => {
    const reason = { where }
    let calls = 0
    let maps = 0
    const actor = createActor(invokeProbe(true, (input) => {
      calls++
      if (calls === failure && !inMap) throw reason
      return input + 1
    }, {
      repeat: (output) => output <= failure,
      map: (output) => {
        maps++
        if (inMap && maps === failure) throw reason
        return output
      },
    }))
    let received
    actor.subscribe({ error: (error) => { received = error } })
    assert.doesNotThrow(() => actor.start())
    assert.equal(actor.getSnapshot().status, 'error')
    assert.equal(actor.getSnapshot().error, reason)
    assert.equal(received, reason)
    assert.equal(calls, failure)
    assert.equal(maps, expectedMaps)
  })
}

test('ActorLogic с начальным done передаёт промис и объект с бросающим геттером then через event.output и assign в финальный output по ссылке; сразу после actor.start() статус done, геттер then не прочитан', () => {
  let reads = 0
  const thenable = { get then() { reads++; throw new Error('then') } }
  for (const value of [Promise.resolve(42), thenable]) {
    let mapped
    const actor = createActor(invokeProbe(true, () => value, {
      map: (output) => { mapped = output; return output },
    }))
    actor.start()
    assert.equal(actor.getSnapshot().status, 'done')
    assert.equal(mapped, value)
    assert.equal(actor.getSnapshot().output, value)
    assert.equal(reads, 0)
  }
})

test('fromPromise с явным await действия: нативный Promise.resolve(42) с собственным бросающим геттером then даёт 42 в invoke.onDone и выходе машины, как прямой await; геттер ни разу не прочитан', async () => {
  let reads = 0
  const promise = Object.defineProperty(Promise.resolve(42), 'then', {
    get() { reads++; throw new Error('then') },
  })
  const expected = await promise
  const action = () => promise
  let received
  const machine = setup({}).createMachine({
    context: { slot: undefined },
    initial: 'step',
    states: {
      step: {
        invoke: {
          src: fromPromise(async ({ input }) => await action(input)),
          onDone: {
            target: 'end',
            actions: assign(({ event }) => {
              received = event.output
              return { slot: received }
            }),
          },
        },
      },
      end: { type: 'final' },
    },
    output: ({ context }) => context.slot,
  })
  const actor = createActor(machine)
  const result = toPromise(actor)
  actor.start()
  assert.equal(await result, expected)
  assert.equal(received, 42)
  assert.equal(actor.getSnapshot().output, 42)
  assert.equal(reads, 0)
})

for (const sync of [true, false]) {
  const mode = sync ? 'ActorLogic с начальным done' : 'fromPromise с явным await'

  test(mode + ': invoke.input передаёт действию функцию из входа машины, после invoke.onDone с reenter — другую функцию из маппера; обе ссылки сохранены, ни одна функция не вызвана', async () => {
    let calls = 0
    const first = () => { calls++ }
    const second = () => { calls++ }
    const inputs = []
    const machine = invokeProbe(sync, (input) => inputs.push(input), {
      repeat: (count) => count === 1,
      map: (count) => count === 1 ? second : count,
    })
    const actor = createActor(machine, { input: first })
    const result = sync ? undefined : toPromise(actor)
    actor.start()
    if (!sync) await result
    assert.equal(actor.getSnapshot().status, 'done')
    assert.equal(inputs.length, 2)
    assert.equal(inputs[0], first)
    assert.equal(inputs[1], second)
    assert.equal(calls, 0)
  })

  for (const [site, failure] of [
    ['action', 'действие бросает при первом входе'],
    ['map', 'маппер в assign на invoke.onDone бросает'],
    ['reject', 'промис действия отклоняется'],
  ]) {
    if (sync && site === 'reject') continue
    const channel = sync ? 'до возврата actor.start()' : 'и в отклонении toPromise'
    test(mode + ': ' + failure + ' с причиной undefined, null, false или 0; статус error, исходная причина сохранена в snapshot.error и у подписчика ' + channel, async () => {
      for (const reason of [undefined, null, false, 0]) {
        let maps = 0
        const machine = invokeProbe(sync, () => {
          if (site === 'reject') return Promise.reject(reason)
          if (site !== 'map') throw reason
          return 1
        }, {
          map: () => { maps++; throw reason },
        })
        const actor = createActor(machine)
        const errors = []
        actor.subscribe({ error: (error) => errors.push(error) })
        const result = sync ? undefined : toPromise(actor)
        actor.start()
        if (!sync) await assert.rejects(result, (error) => Object.is(error, reason))
        assert.equal(actor.getSnapshot().status, 'error')
        assert.equal(actor.getSnapshot().error, reason)
        assert.deepEqual(errors, [reason])
        assert.equal(maps, site === 'map' ? 1 : 0)
      }
    })
  }
}

test('fromPromise с явным await: после выполнения промиса у его значения появился бросающий геттер then; прямой await возвращает значение, промис адаптера отклоняется, маппер invoke.onDone не вызван, snapshot.error и toPromise сохраняют причину', async () => {
  const reason = {}
  const value = {}
  const ready = Promise.resolve(value)
  Object.defineProperty(value, 'then', { get() { throw reason } })
  assert.equal(await ready, value)
  let maps = 0
  const actor = createActor(invokeProbe(false, () => ready, {
    map: () => { maps++ },
  }))
  const result = toPromise(actor)
  actor.start()
  await assert.rejects(result, (error) => error === reason)
  assert.equal(actor.getSnapshot().status, 'error')
  assert.equal(actor.getSnapshot().error, reason)
  assert.equal(maps, 0)
})

test('fromPromise с явным await: после выполнения промиса у его значения появился вызываемый then; прямой await возвращает объект, маппер invoke.onDone получает результат разрешения thenable 42 ровно один раз, машина завершается с выходом 43', async () => {
  const value = {}
  const ready = Promise.resolve(value)
  value.then = (resolve) => resolve(42)
  assert.equal(await ready, value)
  const inputs = []
  const actor = createActor(invokeProbe(false, () => ready, {
    map: (output) => { inputs.push(output); return output + 1 },
  }))
  const result = toPromise(actor)
  actor.start()
  assert.equal(await result, 43)
  assert.deepEqual(inputs, [42])
  assert.equal(actor.getSnapshot().status, 'done')
})

test('Снимок до actor.start() при начальном done дочернего ActorLogic: после восстановления и такта цикла родитель active, ребёнок done, onDone и повторного действия нет; исходный актор завершается, восстановление его финала сохраняет output без повторов', async () => {
  let calls = 0
  let maps = 0
  const machine = invokeProbe(true, (input) => {
    calls++
    return input + 1
  }, {
    map: (output) => { maps++; return output + 1 },
  })
  const original = createActor(machine, { input: 2 })
  assert.equal(calls, 1)
  const copy = createActor(machine, { snapshot: original.getPersistedSnapshot() })
  copy.start()
  await flush()
  assert.equal(copy.getSnapshot().status, 'active')
  assert.equal(childOf(copy.getSnapshot()).getSnapshot().status, 'done')
  assert.equal(calls, 1)
  assert.equal(maps, 0)
  copy.stop()
  original.start()
  assert.equal(original.getSnapshot().status, 'done')
  assert.equal(original.getSnapshot().output, 4)
  const final = createActor(machine, { snapshot: original.getPersistedSnapshot() })
  final.start()
  assert.equal(final.getSnapshot().status, 'done')
  assert.equal(final.getSnapshot().output, 4)
  assert.equal(calls, 1)
  assert.equal(maps, 1)
})

test('Снимок до actor.start() при начальном active дочернего ActorLogic: после JSON и восстановления ребёнок запускается с сохранённым входом через self.send в start, родитель обрабатывает invoke.onDone до возврата start; исходный прогон независим', () => {
  const inputs = []
  const src = {
    getInitialSnapshot: (_, input) => ({ status: 'active', input, output: undefined, error: undefined }),
    start: (_, { self }) => self.send({ type: 'run' }),
    transition: (snapshot, event) => {
      if (event.type !== 'run') return snapshot
      inputs.push(snapshot.input)
      return { status: 'done', output: snapshot.input + 1, error: undefined }
    },
    getPersistedSnapshot: (snapshot) => snapshot,
  }
  const machine = setup({}).createMachine({
    context: ({ input }) => ({ slot: input }),
    initial: 'step',
    states: {
      step: {
        invoke: {
          src,
          input: ({ context }) => context.slot,
          onDone: { target: 'end', actions: assign({ slot: ({ event }) => event.output + 1 }) },
        },
      },
      end: { type: 'final' },
    },
    output: ({ context }) => context.slot,
  })
  const original = createActor(machine, { input: 2 })
  const snapshot = JSON.parse(JSON.stringify(original.getPersistedSnapshot()))
  const copy = createActor(machine, { snapshot })
  assert.deepEqual(inputs, [])
  copy.start()
  assert.equal(copy.getSnapshot().status, 'done')
  assert.equal(copy.getSnapshot().output, 4)
  assert.deepEqual(inputs, [2])
  assert.equal(original.getSnapshot().status, 'active')
  original.start()
  assert.equal(original.getSnapshot().output, 4)
  assert.deepEqual(inputs, [2, 2])
})

test('fromPromise с явным await: после JSON и восстановления активного шага действие повторяется с прежним входом, восстановленный и исходный акторы независимо выполняют onDone и завершаются каждый со своим результатом', async () => {
  const inputs = []
  const pending = []
  const machine = invokeProbe(false, (input) => {
    inputs.push(input)
    return new Promise((resolve) => pending.push(resolve))
  }, { map: (output) => output + 1 })
  const original = createActor(machine, { input: 2 })
  original.start()
  const snapshot = JSON.parse(JSON.stringify(original.getPersistedSnapshot()))
  const copy = createActor(machine, { snapshot })
  copy.start()
  assert.deepEqual(inputs, [2, 2])
  pending[1](3)
  await flush()
  assert.equal(copy.getSnapshot().status, 'done')
  assert.equal(copy.getSnapshot().output, 4)
  assert.equal(original.getSnapshot().status, 'active')
  pending[0](7)
  await flush()
  assert.equal(original.getSnapshot().output, 8)
  assert.equal(copy.getSnapshot().output, 4)
})

test('invoke.onDone с common.kind: ложное условие пропускает первое плечо, второе получает исходный объект в guard и assign, третий guard и остальные мапперы не вызываются', async () => {
  const report = { runId: 'r1', common: { kind: 'ready', id: 'i1' } }
  const calls = []
  const machine = setup({}).createMachine({
    initial: 'check',
    context: { slot: undefined },
    states: {
      check: {
        invoke: {
          src: fromPromise(async () => report),
          onDone: [false, true, true].map((matches, index) => ({
            guard: ({ event }) => {
              calls.push(['guard', index])
              assert.equal(event.output, report)
              return event.output.common.kind === 'ready' && matches
            },
            target: 'end',
            actions: assign(({ event }) => {
              calls.push(['map', index])
              assert.equal(event.output, report)
              return { slot: [event.output.runId, event.output.common.id] }
            }),
          })),
        },
      },
      end: { type: 'final' },
    },
    output: ({ context }) => context.slot,
  })
  const actor = createActor(machine)
  const result = toPromise(actor)
  actor.start()
  assert.deepEqual(await result, ['r1', 'i1'])
  assert.deepEqual(calls, [['guard', 0], ['guard', 1], ['map', 1]])
})

test('invoke.onDone при отсутствии common.kind переходит к безусловному assign с исходным объектом; без otherwise бросок assign отклоняет toPromise, бросок guard даёт ошибку XState до вызова assign', async () => {
  for (const mode of ['otherwise', 'missing', 'guard']) {
    const report = { runId: 'r2' }
    const reason = new Error('common.kind')
    let fallbackCalls = 0
    const machine = setup({}).createMachine({
      initial: 'check',
      context: { slot: undefined },
      states: {
        check: {
          invoke: {
            src: fromPromise(async () => report),
            onDone: [
              {
                guard: ({ event }) => {
                  if (mode === 'guard') throw reason
                  return event.output.common?.kind === 'ready'
                },
                target: 'end',
              },
              {
                target: 'end',
                actions: assign(({ event }) => {
                  fallbackCalls++
                  assert.equal(event.output, report)
                  if (mode === 'missing') throw reason
                  return { slot: event.output.runId }
                }),
              },
            ],
          },
        },
        end: { type: 'final' },
      },
      output: ({ context }) => context.slot,
    })
    const actor = createActor(machine)
    const result = toPromise(actor)
    actor.start()
    if (mode === 'otherwise') assert.equal(await result, 'r2')
    if (mode === 'missing') await assert.rejects(result, (error) => error === reason)
    if (mode === 'guard') {
      await assert.rejects(result, (error) => error !== reason && /guard.*common.kind/s.test(error.message))
    }
    assert.equal(fallbackCalls, mode === 'guard' ? 0 : 1)
  }
})

for (const initial of [true, false]) {
  const position = initial ? 'на начальном переходе из входного слота' : 'на invoke.onDone из результата маппера над event.output'
  test(`XState: assign бросает значение ${position}, корневой актор завершается с error до вычисления output, toPromise сохраняет причину по Object.is для объекта, undefined, null, false, 0 и самого промиса`, async () => {
    for (const reason of [{}, undefined, null, false, 0, Promise.resolve(42)]) {
      let outputs = 0
      const fail = {
        target: 'end',
        actions: assign(({ context, event }) => {
          throw initial ? context.slot : event.output.reason
        }),
      }
      const machine = setup({}).createMachine({
        context: ({ input }) => ({ slot: input }),
        initial: initial ? fail : 'work',
        states: {
          work: {
            invoke: {
              src: fromPromise(async () => ({ reason })),
              onDone: fail,
            },
          },
          end: { type: 'final' },
        },
        output: () => { outputs++ },
      })
      const actor = createActor(machine, { input: reason })
      const result = toPromise(actor)
      actor.start()
      await result.then(() => assert.fail("Ожидался отказ"), error => assert.equal(error, reason))
      assert.equal(actor.getSnapshot().status, 'error')
      assert.equal(actor.getSnapshot().error, reason)
      assert.equal(outputs, 0)
    }
  })
}

for (const [label, mode] of [
  ['геттер common при чтении common.kind бросает Error, XState оборачивает его в ошибку guard', 'path'],
  ['guard бросает undefined, чтение message в XState даёт TypeError', 'undefined'],
  ['guard бросает null, чтение message в XState даёт TypeError', 'null'],
  ['guard бросает объект с бросающим геттером message, XState передаёт исключение геттера по ссылке', 'message'],
]) {
  test(`invoke.onDone: ${label}, toPromise отклоняется с ошибкой корневого актора до следующего guard, assign и входа в цель`, async () => {
    const calls = []
    const cause = new Error('common.kind')
    const report = {
      get common() {
        calls.push('common')
        if (mode === 'path') throw cause
        return { kind: 'ready' }
      },
    }
    const target = {
      target: 'end',
      actions: assign(() => {
        calls.push('assign')
        return {}
      }),
    }
    const machine = setup({}).createMachine({
      initial: 'check',
      states: {
        check: {
          invoke: {
            src: fromPromise(async () => report),
            onDone: [
              {
                ...target,
                guard: ({ event }) => {
                  if (event.output.common.kind !== 'ready') return false
                  if (mode === 'undefined') throw undefined
                  if (mode === 'null') throw null
                  throw { get message() { throw cause } }
                },
              },
              { ...target, guard: () => { calls.push('next guard'); return true } },
              target,
            ],
          },
        },
        end: { type: 'final', entry: () => { calls.push('entry') } },
      },
    })
    const actor = createActor(machine)
    const result = toPromise(actor)
    actor.start()
    await assert.rejects(result, error => {
      assert.equal(actor.getSnapshot().status, 'error')
      assert.equal(actor.getSnapshot().error, error)
      if (mode === 'path') {
        assert.notEqual(error, cause)
        assert.match(error.message, /guard.*common\.kind/s)
      } else if (mode === 'message') {
        assert.equal(error, cause)
      } else {
        assert.ok(error instanceof TypeError)
        assert.match(error.message, /message/)
      }
      return true
    })
    assert.deepEqual(calls, ['common'])
  })
}
