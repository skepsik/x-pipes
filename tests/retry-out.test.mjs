import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pipe, PipeValidationError } from 'x-pipes';

const success = { success: true };

function isValidationError(boundary, cause) {
  return (error) => {
    assert.ok(error instanceof PipeValidationError);
    assert.equal(error.boundary, boundary);
    assert.ok(Object.is(error.cause, cause));
    return true;
  };
}

function standard(validate) {
  return { '~standard': { validate, vendor: 'test', version: 1 } };
}

test('Повтор in отклоняет ту же ссылку; несоответствие out минует запасное ветвление', async () => {
  const input = { n: 1 };
  let maps = 0;
  let actions = 0;
  const graph = pipe();
  graph
    .map((value) => {
      maps += 1;
      return value;
    })
    .then(
      (value) => {
        actions += 1;
        value.n = 0;
        return value;
      },
      {
        in: (value) =>
          value.n > 0 ? success : { diagnostics: 'in', success: false },
        out: () => ({ diagnostics: 'out', success: false }),
        retryOut: 1,
      },
    )
    .end();
  await assert.rejects(
    graph.compile().start(input),
    isValidationError('in', 'in'),
  );
  assert.equal(maps, 1);
  assert.equal(actions, 1);

  const branched = pipe();
  const step = branched.then(() => ({ kind: 'ready' }), {
    out: () => ({ diagnostics: 'bad', success: false }),
    retryOut: 1,
  });
  step
    .invalidOut()
    .map(({ diagnostics }) => diagnostics)
    .end();
  step
    .branchBy('kind')
    .case('ready')
    .map(() => assert.fail('плечо не выбирается'))
    .end()
    .otherwise()
    .map(() => assert.fail('otherwise пропущен'))
    .end();
  assert.equal(await branched.compile().start(), 'bad');
});

test('Сборка retryOut для node и then: форма, диапазон и фиксация лимита', async () => {
  const check = () => success;
  const cases = [
    {
      close(graph, source) {
        graph.to(source);
        source.end();
      },
      register: (graph, options) => graph.node((value) => value, options),
    },
    {
      close(_graph, source) {
        source.end();
      },
      register: (graph, options) => graph.then((value) => value, options),
    },
  ];

  for (const { close, register } of cases) {
    const accepted = pipe();
    close(accepted, register(accepted, { in: check, retryOut: undefined }));
    assert.equal(await accepted.compile().start(1), 1);

    const graph = pipe();
    assert.throws(() => register(graph, { in: check, retryOut: 0 }), TypeError);
    assert.throws(() => register(graph, { retryOut: undefined }), TypeError);
    assert.throws(
      () => register(graph, { out: check, retryOut: '1' }),
      TypeError,
    );
    assert.throws(
      () => register(graph, { out: true, retryOut: -1 }),
      TypeError,
    );
    for (const retryOut of [
      -1,
      1.5,
      Infinity,
      -Infinity,
      NaN,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      assert.throws(
        () => register(graph, { out: check, retryOut }),
        RangeError,
      );
    }
    let attempts = 0;
    const options = {
      out: () => {
        attempts += 1;
        return attempts === 1
          ? { diagnostics: 'retry', success: false }
          : success;
      },
      retryOut: 1,
    };
    const source = register(graph, options);
    options.retryOut = 0;
    close(graph, source);
    assert.equal(await graph.compile().start(2), 2);
    assert.equal(attempts, 2);

    const zero = pipe();
    close(zero, register(zero, { out: check, retryOut: 0 }));
    assert.equal(await zero.compile().start(3), 3);
    const max = pipe();
    close(
      max,
      register(max, { out: check, retryOut: Number.MAX_SAFE_INTEGER }),
    );
    assert.equal(await max.compile().start(4), 4);
  }
});

test('Ноль, пропуск и undefined дают одну попытку; лимит 2 даёт три', async () => {
  for (const options of [
    { out: () => ({ diagnostics: 'once', success: false }) },
    { out: () => ({ diagnostics: 'once', success: false }), retryOut: 0 },
    {
      out: () => ({ diagnostics: 'once', success: false }),
      retryOut: undefined,
    },
  ]) {
    let attempts = 0;
    const graph = pipe();
    graph
      .then(() => {
        attempts += 1;
        return 0;
      }, options)
      .end();
    await assert.rejects(
      graph.compile().start(),
      isValidationError('out', 'once'),
    );
    assert.equal(attempts, 1);
  }

  let successes = 0;
  const recovered = pipe();
  recovered
    .then(
      () => {
        successes += 1;
        return successes;
      },
      {
        out: (value) =>
          value === 3 ? success : { diagnostics: value, success: false },
        retryOut: 2,
      },
    )
    .end();
  assert.equal(await recovered.compile().start(), 3);
  assert.equal(successes, 3);

  const last = { diagnostics: 'third' };
  let failures = 0;
  const exhausted = pipe();
  exhausted
    .then(
      () => {
        failures += 1;
        return failures;
      },
      {
        out: (value) => ({
          diagnostics: value === 3 ? last : value,
          success: false,
        }),
        retryOut: 2,
      },
    )
    .end();
  await assert.rejects(
    exhausted.compile().start(),
    isValidationError('out', last),
  );
  assert.equal(failures, 3);

  const actionCause = {};
  let actionCalls = 0;
  const failed = pipe();
  failed
    .then(
      () => {
        actionCalls += 1;
        return Promise.reject(actionCause);
      },
      {
        out: () => success,
        retryOut: 1,
      },
    )
    .end();
  await assert.rejects(
    failed.compile().start(),
    (error) => error === actionCause,
  );
  assert.equal(actionCalls, 1);

  const checkCause = {};
  let checkCalls = 0;
  const broken = pipe();
  broken
    .then(
      () => {
        checkCalls += 1;
        return 0;
      },
      {
        out: () => {
          throw checkCause;
        },
        retryOut: 1,
      },
    )
    .end();
  await assert.rejects(
    broken.compile().start(),
    (error) => error === checkCause,
  );
  assert.equal(checkCalls, 1);

  const input = { n: 1 };
  let retryActions = 0;
  const invalidIn = pipe();
  invalidIn
    .then(
      (value) => {
        retryActions += 1;
        value.n = 0;
        return 0;
      },
      {
        in: (value) =>
          value.n > 0 ? success : { diagnostics: 'retry-in', success: false },
        out: () => ({ diagnostics: 'out', success: false }),
        retryOut: 1,
      },
    )
    .end();
  await assert.rejects(
    invalidIn.compile().start(input),
    isValidationError('in', 'retry-in'),
  );
  assert.equal(retryActions, 1);
});

test('Исчерпание, явный возврат и новая серия на одном узле', async () => {
  const input = { n: 1 };
  const diagnostics = ['first', 'second', 'third'];
  let entryMaps = 0;
  let invalidMaps = 0;
  let ins = 0;
  let actions = 0;
  let outs = 0;
  let continued = 0;
  const graph = pipe();
  const node = graph.node(
    () => {
      actions += 1;
      return { kind: 'ready', n: actions };
    },
    {
      in: () => {
        ins += 1;
        return success;
      },
      out: () => {
        outs += 1;
        return outs === 4
          ? success
          : { diagnostics: diagnostics[outs - 1], success: false };
      },
      retryOut: 1,
    },
  );
  graph
    .map((value) => {
      entryMaps += 1;
      return value;
    })
    .to(node);
  node
    .invalidOut()
    .map(({ diagnostics: current, input: currentInput }) => {
      invalidMaps += 1;
      assert.equal(currentInput, input);
      assert.equal(current, 'second');
      return currentInput;
    })
    .to(node);
  node
    .map((value) => {
      continued += 1;
      return value;
    })
    .branchBy('kind')
    .case('ready')
    .map((value) => value.n)
    .end()
    .exhaustive();
  assert.equal(await graph.compile().start(input), 4);
  assert.equal(ins, 4);
  assert.equal(actions, 4);
  assert.equal(outs, 4);
  assert.equal(entryMaps, 1);
  assert.equal(invalidMaps, 1);
  assert.equal(continued, 1);

  const thrown = {};
  const failed = pipe();
  const step = failed.node(() => 0, {
    out: () => ({ diagnostics: 'bad', success: false }),
    retryOut: 1,
  });
  failed.to(step);
  step
    .invalidOut()
    .map(() => {
      throw thrown;
    })
    .end();
  step.end();
  await assert.rejects(failed.compile().start(), (error) =>
    Object.is(error, thrown),
  );
});

test('Исключение геттера вердикта не запускает повтор и ребро несоответствия', async () => {
  const reason = {};
  for (const check of [
    () =>
      Object.defineProperty({ success: false }, 'diagnostics', {
        get() {
          throw reason;
        },
      }),
    standard(() =>
      Object.defineProperty({}, 'issues', {
        get() {
          throw reason;
        },
      }),
    ),
  ]) {
    let attempts = 0;
    const graph = pipe();
    const step = graph.then(
      () => {
        attempts += 1;
        return 0;
      },
      { out: check, retryOut: 1 },
    );
    step
      .invalidOut()
      .map(() => assert.fail('исключение обходит ребро'))
      .end();
    step.end();
    await assert.rejects(graph.compile().start(), (error) => error === reason);
    assert.equal(attempts, 1);
  }
});

test('Обычное саморебро начинает серию с полным лимитом', async () => {
  let attempts = 0;
  const graph = pipe();
  const node = graph.node(
    () => {
      attempts += 1;
      return { attempts, kind: attempts < 4 ? 'again' : 'done' };
    },
    {
      out: (value) =>
        value.attempts % 2 === 0
          ? success
          : { diagnostics: value.attempts, success: false },
      retryOut: 1,
    },
  );
  graph.to(node);
  node
    .branchBy('kind')
    .case('again')
    .to(node)
    .case('done')
    .map((value) => value.attempts)
    .end()
    .exhaustive();
  assert.equal(await graph.compile().start(), 4);
  assert.equal(attempts, 4);
});

test('Соседние узлы ведут независимые серии повторов', async () => {
  const order = [];
  let outs = 0;
  const graph = pipe();
  const first = graph.node(
    () => {
      order.push('A');
      return 'A';
    },
    {
      out: () => {
        outs += 1;
        return order.filter((name) => name === 'A').length === 1
          ? { diagnostics: 'A', success: false }
          : success;
      },
      retryOut: 1,
    },
  );
  const second = graph.node(
    () => {
      order.push('B');
      return 'B';
    },
    {
      out: () => {
        outs += 1;
        return order.filter((name) => name === 'B').length < 3
          ? { diagnostics: 'B', success: false }
          : success;
      },
      retryOut: 2,
    },
  );
  graph.to(first);
  first.to(second);
  second.end();
  assert.equal(await graph.compile().start(), 'B');
  assert.deepEqual(order, ['A', 'A', 'B', 'B', 'B']);
  assert.equal(outs, 5);
});

test('Перекрывающиеся прогоны изолируют вердикт, остаток и чтение полей', async () => {
  const input = {};
  const output = {};
  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const reads = [];
  let attempts = 0;
  let outs = 0;

  function verdict(ok, diagnostics) {
    return {
      get diagnostics() {
        reads.push('diagnostics');
        return diagnostics;
      },
      get success() {
        reads.push('success');
        return ok;
      },
    };
  }

  const graph = pipe();
  const node = graph.node(
    async (value) => {
      assert.equal(value, input);
      attempts += 1;
      if (attempts === 2) {
        paused.resolve();
        await resume.promise;
      }
      return output;
    },
    {
      out: (value) => {
        assert.equal(value, output);
        outs += 1;
        return outs === 3 ? verdict(true) : verdict(false, outs);
      },
      retryOut: 1,
    },
  );
  graph.to(node);
  node
    .invalidOut()
    .map(({ diagnostics, input: current }) => {
      assert.equal(current, input);
      return diagnostics;
    })
    .end();
  node
    .map((value) => {
      assert.equal(value, output);
      return value;
    })
    .branchBy('kind')
    .case('ready')
    .end()
    .otherwise()
    .map((value) => value)
    .end();

  const { start } = graph.compile();
  const first = start(input);
  await paused.promise;
  assert.equal(await start(input), output);
  resume.resolve();
  assert.equal(await first, 4);
  assert.equal(attempts, 4);
  assert.equal(outs, 4);
  assert.deepEqual(reads, [
    'success',
    'diagnostics',
    'success',
    'diagnostics',
    'success',
    'success',
    'diagnostics',
  ]);
});
