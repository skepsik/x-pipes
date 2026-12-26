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

test('retryOut повторяет then и сохраняет исходное значение Zod', async () => {
  const output = z.string().transform((value) => Number(value));
  const standard = output['~standard'];
  let attempts = 0;
  let checks = 0;
  const graph = pipe();
  graph
    .then(
      (value) => {
        attempts += 1;
        return attempts === 1 ? 0 : value;
      },
      {
        out: {
          '~standard': {
            validate(value) {
              checks += 1;
              return standard.validate(value);
            },
            vendor: standard.vendor,
            version: standard.version,
          },
        },
        retryOut: 1,
      },
    )
    .end();
  assert.equal(await graph.compile().start('42'), '42');
  assert.equal(attempts, 2);
  assert.equal(checks, 2);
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
