import assert from 'node:assert/strict';
import test from 'node:test';
import * as api from 'x-pipes';

test('Публичные экспорты и обычное продолжение из архива', async () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'PipeEngineError',
    'PipeError',
    'PipeFailure',
    'PipeRoutingError',
    'PipeValidationError',
    'pipe',
  ]);
  const graph = api.pipe();
  const node = graph.node((x) => x + 1);
  let attempts = 0;
  let checks = 0;
  const checked = graph.then(
    (x) => {
      attempts += 1;
      return attempts === 1 ? 0 : x.length;
    },
    {
      out: (n) => {
        checks += 1;
        return n > 10
          ? { success: true }
          : { diagnostics: 'short', success: false };
      },
      retryOut: 1,
    },
  );
  checked
    .invalidOut()
    .map(({ diagnostics }) => diagnostics.length)
    .end();
  checked.to(node);
  node.end();
  assert.equal(await graph.compile().start('test-string'), 12);
  assert.equal(attempts, 2);
  assert.equal(checks, 2);
  assert.ok(
    new api.PipeValidationError('out', undefined) instanceof api.PipeError,
  );
});
