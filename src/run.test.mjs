import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pipe } from '../dist/index.js'

test('Выход без шага сдаёт значение слота', async () => {
  const mapped = pipe()
  mapped.end(String)
  assert.equal(await mapped.compile().start(7), '7')

  const identity = pipe()
  identity.end()
  const { start } = identity.compile()
  const value = { n: 1 }
  const reason = {}
  assert.equal(await start(7), 7)
  assert.equal(await start(Promise.resolve(value)), value)
  await assert.rejects(start(Promise.reject(reason)), (error) => error === reason)

  const thenable = pipe()
  thenable.end(() => ({ then: (resolve) => resolve(7) }))
  assert.equal(await thenable.compile().start(undefined), 7)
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

test('Синхронное определение не получает start', () => {
  const graph = pipe({ sync: true })
  graph.end()
  assert.equal('start' in graph.compile(), false)
})
