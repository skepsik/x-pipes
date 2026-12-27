import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pipe,
  PipeFailure,
  PipeRoutingError,
  PipeValidationError,
} from 'x-pipes';

const success = { success: true };

function isValidationError(boundary, cause) {
  return (error) => {
    assert.ok(error instanceof PipeValidationError);
    assert.equal(error.boundary, boundary);
    assert.ok(Object.is(error.cause, cause));
    return true;
  };
}

test('invalidOut есть только при out и отсутствует после map и на самом ребре', () => {
  const nodeGraph = pipe();
  const node = nodeGraph.node((value) => value, { out: () => success });
  assert.equal(typeof node.invalidOut, 'function');
  const nodeMismatch = node.invalidOut();
  assert.equal(nodeMismatch.invalidOut, undefined);
  assert.equal(nodeMismatch.branchBy, undefined);
  assert.equal(node.map((value) => value).invalidOut, undefined);
  assert.equal(nodeGraph.node((value) => value).invalidOut, undefined);
  assert.equal(
    nodeGraph.node((value) => value, { in: () => success }).invalidOut,
    undefined,
  );

  const thenGraph = pipe();
  const chained = thenGraph.then((value) => value, { out: () => success });
  assert.equal(typeof chained.invalidOut, 'function');
  const thenMismatch = chained.invalidOut();
  assert.equal(thenMismatch.invalidOut, undefined);
  assert.equal(thenMismatch.branchBy, undefined);
  assert.equal(chained.map((value) => value).invalidOut, undefined);

  const plainThen = pipe();
  assert.equal(plainThen.then((value) => value).invalidOut, undefined);
  const inputThen = pipe();
  assert.equal(
    inputThen.then((value) => value, { in: () => success }).invalidOut,
    undefined,
  );
});

test('После отказа then можно открыть invalidOut и закрыть оба продолжения', async () => {
  const graph = pipe();
  const source = graph.then((value) => value, { out: () => success });
  assert.throws(() => source.then((value) => value, {}), TypeError);
  source.invalidOut().end();
  source.end();
  assert.equal(await graph.compile().start(1), 1);
});

test('Поздний и повторный invalidOut бросают и сохраняют сборку', async () => {
  const graph = pipe();
  const node = graph.node((value) => value, { out: () => success });
  graph.to(node);
  node.map((value) => value).end();
  assert.throws(() => node.invalidOut(), /already been used/);
  assert.equal(await graph.compile().start(2), 2);

  const branched = pipe();
  const step = branched.node((value) => value, { out: () => success });
  branched.to(step);
  step.branchBy('kind').case('ready').end().exhaustive();
  assert.throws(() => step.invalidOut(), /already been used/);
  assert.deepEqual(await branched.compile().start({ kind: 'ready' }), {
    kind: 'ready',
  });

  const again = pipe();
  const checked = again.node((value) => value, { out: () => success });
  again.to(checked);
  checked.invalidOut().end();
  assert.throws(() => checked.invalidOut(), /already been opened/);
  checked.end();
  const { start } = again.compile();
  assert.throws(() => checked.invalidOut(), /already compiled/);
  assert.equal(await start(3), 3);
});

test('compile требует закрыть каждое продолжение по отдельности', async () => {
  const graph = pipe();
  graph.end();
  const unreachable = graph.node((value) => value, { out: () => success });
  const mismatch = unreachable.invalidOut();
  assert.throws(() => graph.compile(), /Edge has no target/);
  mismatch.end();
  assert.throws(() => graph.compile(), /Edge has no target/);
  unreachable.end();
  assert.equal(await graph.compile().start(4), 4);
});

test('Отказ обычного коннектора сохраняет возможность открыть invalidOut', async () => {
  const graph = pipe();
  const node = graph.node((value) => value, { out: () => success });
  graph.to(node);
  const foreign = pipe().node((value) => value);
  assert.throws(() => node.to(foreign), /another graph/);
  node.invalidOut().end();
  node.end();
  assert.equal(await graph.compile().start(5), 5);

  const branched = pipe();
  const step = branched.then((value) => value, { out: () => success });
  assert.throws(() => step.branchBy(''), /Branch path/);
  step.invalidOut().end();
  step.end();
  assert.equal(await branched.compile().start(6), 6);
});

test('Отказ to на открытом ребре несоответствия не закрывает Source', async () => {
  const graph = pipe();
  const node = graph.node((value) => value, { out: () => success });
  graph.to(node);
  const mismatch = node.invalidOut();
  const foreign = pipe().node((value) => value);
  assert.throws(() => mismatch.to(foreign), /another graph/);
  assert.throws(() => node.invalidOut(), /already been opened/);
  mismatch.end();
  node.end();
  assert.equal(await graph.compile().start(7), 7);
});

test('Успех, несоответствие с ребром и без него, исключение и отказ действия', async () => {
  const issues = [{ message: 'bad' }];
  const input = { n: 1 };
  const output = { n: 2 };

  const ok = pipe();
  const okStep = ok.then(
    (value) => {
      value.n = 2;
      return output;
    },
    { out: () => success },
  );
  okStep
    .invalidOut()
    .map(() => assert.fail('успех не идёт на ребро несоответствия'))
    .end();
  okStep.end();
  assert.equal(await ok.compile().start(input), output);

  const handled = pipe();
  const handledStep = handled.then(
    (value) => {
      value.n = 9;
      return output;
    },
    { out: () => ({ diagnostics: issues, success: false }) },
  );
  handledStep
    .invalidOut()
    .map((value) => {
      assert.equal(value.input, input);
      assert.equal(value.input.n, 9);
      assert.equal(value.diagnostics, issues);
      return value.input.n;
    })
    .end();
  handledStep.map(() => assert.fail('обычное продолжение пропущено')).end();
  assert.equal(await handled.compile().start(input), 9);

  const terminal = pipe();
  terminal
    .then(() => output, {
      out: () => ({ diagnostics: issues, success: false }),
    })
    .end();
  await assert.rejects(
    terminal.compile().start(input),
    isValidationError('out', issues),
  );

  const reason = {};
  const broken = pipe();
  const brokenStep = broken.then(() => output, {
    out: () => {
      throw reason;
    },
  });
  brokenStep
    .invalidOut()
    .map(() => assert.fail('исключение проверки обходит ребро'))
    .end();
  brokenStep.end();
  await assert.rejects(
    broken.compile().start(input),
    (error) => error === reason,
  );

  const failed = pipe();
  const failedStep = failed.then(() => Promise.reject(reason), {
    out: () => success,
  });
  failedStep
    .invalidOut()
    .map(() => assert.fail('отказ действия обходит ребро'))
    .end();
  failedStep.end();
  await assert.rejects(
    failed.compile().start(input),
    (error) => error === reason,
  );
});

test('Явный возврат через invalidOut и отказ с данными ребра', async () => {
  const graph = pipe();
  let attempts = 0;
  const node = graph.node(
    (value) => {
      attempts += 1;
      return attempts === 1 ? 0 : value;
    },
    {
      out: (value) =>
        value > 0 ? success : { diagnostics: 'retry', success: false },
    },
  );
  graph.to(node);
  node
    .invalidOut()
    .map(({ input }) => input)
    .to(node);
  node.end();
  assert.equal(await graph.compile().start(8), 8);
  assert.equal(attempts, 2);

  const failed = pipe();
  const failedStep = failed.then(() => 0, {
    out: () => ({ diagnostics: 'nope', success: false }),
  });
  failedStep.invalidOut().fail();
  failedStep.end();
  await assert.rejects(failed.compile().start('in'), (error) => {
    assert.ok(error instanceof PipeFailure);
    assert.deepEqual(error.cause, { diagnostics: 'nope', input: 'in' });
    return true;
  });
});

test('invalidOut.map.then сохраняет проверки нового действия и его invalidOut', async () => {
  const graph = pipe();
  const first = graph.then(() => 0, {
    out: () => ({ diagnostics: 'first', success: false }),
  });
  const second = first
    .invalidOut()
    .map(({ input }) => input)
    .then((value) => value.length, {
      in: (value) =>
        typeof value === 'string'
          ? success
          : { diagnostics: 'in', success: false },
      out: (value) =>
        value > 10 ? success : { diagnostics: 'second', success: false },
    });
  second
    .invalidOut()
    .map(({ diagnostics }) => diagnostics.length)
    .end();
  second.branchBy('kind').case('ready').end().exhaustive();
  first.end();
  assert.equal(await graph.compile().start('ab'), 6);
});

test('Несоответствие пропускает otherwise и exhaustive обычного ветвления', async () => {
  for (const fallback of ['otherwise', 'exhaustive']) {
    const graph = pipe();
    const step = graph.then(() => ({ kind: 'ready' }), {
      out: () => ({ diagnostics: 'bad', success: false }),
    });
    step
      .invalidOut()
      .map(({ diagnostics }) => diagnostics)
      .end();
    const branch = step
      .branchBy('kind')
      .case('ready')
      .map(() => assert.fail('плечо не выбирается'))
      .end();
    if (fallback === 'otherwise')
      branch
        .otherwise()
        .map(() => assert.fail('otherwise пропущен'))
        .end();
    else branch.exhaustive();
    assert.equal(await graph.compile().start(), 'bad');
  }

  const routed = pipe();
  routed
    .then(() => ({ kind: 'ready' }), {
      out: () => success,
    })
    .branchBy('kind')
    .case('missing')
    .end()
    .exhaustive();
  await assert.rejects(routed.compile().start(), {
    message: 'No matching branch for kind',
    name: PipeRoutingError.name,
  });
});
