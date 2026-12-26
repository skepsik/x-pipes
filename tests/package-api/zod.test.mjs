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
