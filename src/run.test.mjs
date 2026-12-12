import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pipe } from '../dist/index.js'

test('Выход без шага сдаёт значение слота', async () => {
  const mapped = pipe()
  mapped.end(String)
  assert.equal(await mapped.compile().start(7), '7')

  const identity = pipe()
  identity.end()
  const definition = identity.compile()
  assert.equal('transition' in definition, false)
  const { start } = definition
  const value = { n: 1 }
  const reason = {}
  const result = start(7)
  assert.ok(result instanceof Promise)
  assert.equal(await result, 7)
  assert.equal(await start(Promise.resolve(value)), value)
  await assert.rejects(start(Promise.reject(reason)), (error) => error === reason)

  const thenable = pipe()
  thenable.end(() => ({ then: (resolve) => resolve(7) }))
  assert.equal(await thenable.compile().start(undefined), 7)

  const nonCallableThen = { then: 7 }
  assert.equal(await start(nonCallableThen), nonCallableThen)
})

test('Первое ребро пишет вход, следующие переходят после ожидания шага', async () => {
  const calls = []
  const graph = pipe()
  const first = graph.place((n) => {
    calls.push(['first', n])
    return n + 1
  })
  graph.to(first, (n) => {
    calls.push(['entry', n])
    return n * 2
  })
  first.then(async (n) => {
    calls.push(['second', n])
    return n + 1
  }).then((n) => {
    calls.push(['third', n])
    return n
  }).end()

  const { start } = graph.compile()
  assert.deepEqual(calls, [])
  const result = start(4)
  assert.deepEqual(calls, [['entry', 4], ['first', 8]])
  assert.equal(await result, 10)
  assert.deepEqual(calls, [['entry', 4], ['first', 8], ['second', 9], ['third', 10]])
})

test('Ожидание шага читает then результата один раз перед end(map)', async () => {
  let reads = 0
  const value = {
    get then() {
      reads += 1
      if (reads > 1) throw new Error('Повторное чтение then')
      return undefined
    },
  }
  const graph = pipe()
  graph.then(() => value).end((result) => {
    assert.equal(result, value)
    return 'ok'
  })

  assert.equal(await graph.compile().start(undefined), 'ok')
  assert.equal(reads, 1)
})

test('Ожидание слота не вызывает собственный then нативного промиса', async () => {
  const input = Promise.resolve(7)
  input.then = () => { throw new Error('Вызван собственный then') }
  const graph = pipe()
  graph.end()

  assert.equal(await graph.compile().start(input), 7)
})

test('Ожидание возврата шага не вызывает собственный then нативного промиса', async () => {
  const result = Promise.resolve(7)
  result.then = () => { throw new Error('Вызван собственный then') }
  const graph = pipe()
  graph.then(() => result).end((n) => n + 1)

  assert.equal(await graph.compile().start(undefined), 8)
})

test('Отказом шага становится его исключение или его промис, не входной промис', async () => {
  const reason = {}
  for (const step of [
    () => { throw reason },
    () => Promise.reject(reason),
  ]) {
    const graph = pipe()
    const input = Promise.reject({})
    input.catch(() => {})
    let thenCalls = 0
    input.then = (...args) => {
      thenCalls += 1
      return Promise.prototype.then.call(input, ...args)
    }

    let called = false
    graph.then((value) => {
      assert.equal(value, input)
      return step()
    }).then(() => { called = true }).end()
    await assert.rejects(graph.compile().start(input), (error) => error === reason)
    assert.equal(thenCalls, 0)
    assert.equal(called, false)
  }
})

test('Исключение map отклоняет промис и не запускает шаг цели', async () => {
  const reason = {}
  for (const useEntry of [true, false]) {
    const graph = pipe()
    let called = false
    const target = graph.place(() => { called = true })
    target.end()
    const source = useEntry ? graph : graph.then((n) => n)
    source.to(target, () => { throw reason })
    await assert.rejects(graph.compile().start(1), (error) => error === reason)
    assert.equal(called, false)
  }
})

test('Саморебро заново вызывает шаг со значением перехода', async () => {
  const graph = pipe()
  const reason = {}
  const inputs = []
  const place = graph.place((n) => {
    inputs.push(n)
    if (inputs.length === 2) throw reason
    return n + 1
  })
  graph.to(place)
  place.to(place, (n) => n * 2)

  await assert.rejects(graph.compile().start(3), (error) => error === reason)
  assert.deepEqual(inputs, [3, 8])
})

test('Одно определение запускает независимые прогоны без копирования входа', async () => {
  const graph = pipe()
  const releases = []
  graph.then((shared) => {
    const n = ++shared.n
    return new Promise((resolve) => { releases.push(() => resolve(n)) })
  }).then((n) => n * 10).end()

  const shared = { n: 0 }
  const { start } = graph.compile()
  const first = start(shared)
  const second = start(shared)
  assert.equal(shared.n, 2)
  releases[1]()
  assert.equal(await second, 20)
  releases[0]()
  assert.equal(await first, 10)
})

test('Синхронный выход без шага возвращает вход или результат map', () => {
  const graph = pipe({ sync: true })
  graph.end()
  const input = { n: 7 }
  const definition = graph.compile()
  assert.equal('transition' in definition, false)
  assert.equal(definition.start(input), input)

  const mapped = pipe({ sync: true })
  mapped.end(String)
  assert.equal(mapped.compile().start(7), '7')
})

test('Синхронные шаги передают результат по цепочке в стеке start', () => {
  const graph = pipe({ sync: true })
  const input = {}
  let output
  graph.then((value) => {
    assert.equal(value, input)
    return { ...value, a: 1 }
  }).then((value) => {
    assert.deepEqual(value, { a: 1 })
    return { ...value, b: 2 }
  }).then((value) => {
    assert.deepEqual(value, { a: 1, b: 2 })
    output = { ...value, c: 3 }
    return output
  }).end()

  const result = graph.compile().start(input)
  assert.deepEqual(result, { a: 1, b: 2, c: 3 })
  assert.equal(result, output)
})

test('Синхронный шаг передаёт промис async-функции без ожидания', async () => {
  const graph = pipe({ sync: true })
  let received
  graph.then(async (n) => n + 1).then((value) => {
    assert.ok(value instanceof Promise)
    received = value
    return 'ok'
  }).end()

  assert.equal(graph.compile().start(7), 'ok')
  assert.equal(await received, 8)
})

test('Отклонённый промис остаётся значением синхронного ребра и выхода', async () => {
  const graph = pipe({ sync: true })
  const reason = {}
  let result
  let handled
  let thenCalls = 0
  graph.then(() => {
    result = Promise.reject(reason)
    handled = result.catch((error) => assert.equal(error, reason))
    result.then = (...args) => {
      thenCalls += 1
      return Promise.prototype.then.call(result, ...args)
    }
    return result
  }).then((value) => {
    assert.equal(value, result)
    return 'ok'
  }).end()
  assert.equal(graph.compile().start(undefined), 'ok')

  const identity = pipe({ sync: true })
  identity.end()
  assert.equal(identity.compile().start(result), result)
  await handled
  assert.equal(thenCalls, 0)
})

test('Синхронный start бросает исключение шага или map', () => {
  const reason = {}
  for (const assemble of [
    (graph, fail) => graph.then(fail).end(),
    (graph, fail) => graph.end(fail),
    (graph, fail) => graph.then((value) => value).end(fail),
  ]) {
    const graph = pipe({ sync: true })
    assemble(graph, () => { throw reason })
    const { start } = graph.compile()
    assert.throws(() => start(1), (error) => error === reason)
  }
})

test('Синхронное саморебро снова вызывает шаг до микрозадачи', () => {
  const graph = pipe({ sync: true })
  const reason = {}
  const inputs = []
  let microtaskRan = false
  const place = graph.place((n) => {
    assert.equal(microtaskRan, false)
    inputs.push(n)
    if (inputs.length === 2) throw reason
    return n + 1
  })
  graph.to(place)
  place.to(place, (n) => n * 2)

  const { start } = graph.compile()
  queueMicrotask(() => { microtaskRan = true })
  assert.throws(() => start(3), (error) => error === reason)
  assert.deepEqual(inputs, [3, 8])
})

test('Вложенный синхронный start использует отдельный слот и тот же объект входа', () => {
  const graph = pipe({ sync: true })
  const shared = { n: 0 }
  graph.then((value) => {
    assert.equal(value, shared)
    return { n: ++value.n }
  }).then((value) => {
    if (value.n === 1) assert.deepEqual(start(shared), { n: 2 })
    return value
  }).end()

  const { start } = graph.compile()
  assert.deepEqual(start(shared), { n: 1 })
  assert.equal(shared.n, 2)
})
