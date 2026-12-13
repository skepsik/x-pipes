import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pipe } from '../dist/index.js'

test('Чужое место не тратит продолжение хвоста', () => {
  const graph = pipe()
  const own = graph.place((value) => value)
  const foreign = pipe().place((value) => value)

  assert.throws(() => graph.to(foreign))

  graph.to(own)
  own.end()
  assert.doesNotThrow(() => graph.compile())
})

test('Оборванное недостижимое место можно продолжить после отказа compile', () => {
  const graph = pipe()
  const unreachable = graph.place((value) => value)
  graph.end()

  assert.throws(() => graph.compile())

  unreachable.end()
  assert.doesNotThrow(() => graph.compile())
})

test('Второй to бросает и сохраняет первое ребро', async () => {
  const graph = pipe()
  const first = graph.place(() => 'first')
  const second = graph.place(() => 'second')
  graph.to(first)

  assert.throws(() => graph.to(second))

  first.end()
  second.end()
  assert.equal(await graph.compile().start(undefined), 'first')
})

test('Второй g.then бросает, а первый хвост можно продолжить', async () => {
  const graph = pipe()
  const tail = graph.then((n) => n + 1)

  assert.throws(() => graph.then((n) => n + 10))

  tail.end()
  assert.equal(await graph.compile().start(7), 8)
})

test('Второй place.then бросает, а первый хвост можно продолжить', async () => {
  const graph = pipe()
  const place = graph.place((n) => n + 1)
  graph.to(place)
  const tail = place.then((n) => n * 2)

  assert.throws(() => place.then((n) => n * 10))

  tail.end()
  assert.equal(await graph.compile().start(7), 16)
})

test('Входной хвост можно продолжить после отказа compile', () => {
  const graph = pipe()

  assert.throws(() => graph.compile())

  graph.end()
  assert.doesNotThrow(() => graph.compile())
})

test('Саморебро закрывает граф без end', () => {
  const graph = pipe()
  const place = graph.place((n) => n)
  graph.to(place)
  place.to(place)

  assert.doesNotThrow(() => graph.compile())
})

test('in не тратит продолжение и доступен после закрытия графа', () => {
  const graph = pipe()
  const place = graph.place((n) => n)
  graph.to(place)

  assert.doesNotThrow(() => place.in(7))
  assert.throws(() => graph.compile())

  place.end()
  graph.compile()

  assert.doesNotThrow(() => place.in(7))
  assert.throws(() => graph.place((n) => n))
  assert.throws(() => place.then((n) => n))
  assert.throws(() => place.to(place))
  assert.throws(() => place.end())
  assert.throws(() => graph.compile())
})
