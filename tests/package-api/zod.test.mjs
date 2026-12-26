import assert from 'node:assert/strict';
import test from 'node:test';
import { pipe } from 'x-pipes';
import { z } from 'zod';

test('Zod проверяет вход и выход, граф передаёт значения до преобразования', async () => {
  const input = z.object({ text: z.string() });
  const output = z.string().transform((value) => Number(value));
  const value = { text: '42' };
  const graph = pipe();
  graph
    .then(
      (original) => {
        assert.strictEqual(original, value);
        return original.text;
      },
      { in: input, out: output },
    )
    .end();
  assert.equal(await graph.compile().start(value), '42');
});

test('invalidOut получает вход схемы и диагностику Zod', async () => {
  const text = z.string();
  const graph = pipe();
  const step = graph.then((value) => value.length, {
    in: text,
    out: z.string(),
  });
  step
    .invalidOut()
    .map(({ diagnostics, input }) => {
      assert.equal(input, 'ab');
      assert.ok(Array.isArray(diagnostics[0]?.path));
      return input;
    })
    .end();
  step.map(() => 'ok').end();
  assert.equal(await graph.compile().start('ab'), 'ab');
});
