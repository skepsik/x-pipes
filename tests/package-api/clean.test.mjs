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
  const checked = graph.then((x) => x.length, {
    out: (n) =>
      n > 10 ? { success: true } : { diagnostics: 'short', success: false },
  });
  checked
    .invalidOut()
    .map(({ diagnostics }) => diagnostics.length)
    .end();
  checked.to(node);
  node.end();
  assert.equal(await graph.compile().start('test'), 5);
  assert.ok(
    new api.PipeValidationError('out', undefined) instanceof api.PipeError,
  );
});
