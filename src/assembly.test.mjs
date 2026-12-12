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
