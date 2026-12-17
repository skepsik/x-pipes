import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pipe, PipeFailure } from 'x-pipes';

test('Отказ перехода в чужой узел не тратит точку продолжения', async () => {
  const graph = pipe();
  const own = graph.node((value) => value * 2);
  const foreign = pipe().node((value) => value);
  const mapped = graph.map((value) => value + 1);

  assert.throws(() => mapped.to(foreign));

  own.end();
  mapped.to(own);
  assert.equal(await graph.compile().start(3), 8);
});

test('Оборванное ребро недостижимого узла можно закрыть после отказа compile', () => {
  const graph = pipe();
  const unreachable = graph.node((value) => value).map(String);
  graph.end();

  assert.throws(() => graph.compile());

  unreachable.end();
  assert.doesNotThrow(() => graph.compile());
});

test('Второй to бросает и сохраняет первое ребро', async () => {
  const graph = pipe();
  const first = graph.node(() => 'first');
  const second = graph.node(() => 'second');
  graph.to(first);

  assert.throws(() => graph.to(second));

  first.end();
  second.end();
  assert.equal(await graph.compile().start(), 'first');
});

test('Повторный коннектор после map или then бросает, оставляя новую точку доступной', async () => {
  const graph = pipe();
  const mapped = graph.map((n) => n + 1);
  const source = mapped.then((n) => n * 2);

  for (const used of [graph, mapped]) {
    assert.throws(() => used.map((n) => n));
    assert.throws(() => used.then((n) => n));
    assert.throws(() => used.end());
    assert.throws(() => used.fail());
  }

  source.end();
  assert.throws(() => source.end());
  assert.equal(await graph.compile().start(7), 16);
});

test('fail занимает точку, оставляя незакрытое ребро узла доступным после отказа compile', async () => {
  const graph = pipe();
  const node = graph.node((value) => value);
  assert.equal(graph.fail(), undefined);
  assert.throws(() => graph.fail());
  assert.throws(() => graph.map(String));
  assert.throws(() => graph.then(String));
  assert.throws(() => graph.to(node));
  assert.throws(() => graph.end());
  assert.throws(() => graph.compile(), /Edge has no target/);

  node.fail();
  const { start } = graph.compile();
  assert.throws(() => node.fail(), /Graph is already compiled/);
  await assert.rejects(
    start('entry'),
    (error) => error instanceof PipeFailure && error.cause === 'entry',
  );
});

test('fail после end бросает и сохраняет успешный выход', async () => {
  const graph = pipe();
  graph.end();
  assert.throws(() => graph.fail());
  assert.equal(await graph.compile().start(7), 7);
});

test('Незакрытое входное ребро можно продолжить после отказа compile', () => {
  const graph = pipe();

  assert.throws(() => graph.compile());

  const mapped = graph.map(String);
  assert.throws(() => graph.compile());

  mapped.end();
  assert.doesNotThrow(() => graph.compile());
});

test('Саморебро закрывает граф без end', () => {
  const graph = pipe();
  const node = graph.node((n) => n);
  graph.to(node);
  node.to(node);

  assert.doesNotThrow(() => graph.compile());
});

test('in не тратит продолжение и доступен после закрытия графа', () => {
  const graph = pipe();
  const node = graph.node((n) => n);
  graph.to(node);

  assert.doesNotThrow(() => node.in(7));
  assert.throws(() => graph.compile());

  node.end();
  graph.compile();

  assert.doesNotThrow(() => node.in(7));
  assert.throws(() => graph.node((n) => n));
  assert.throws(() => node.map((n) => n));
  assert.throws(() => node.then((n) => n));
  assert.throws(() => node.to(node));
  assert.throws(() => node.end());
  assert.throws(() => graph.compile());
});
