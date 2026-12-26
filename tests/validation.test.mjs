import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import {
  pipe,
  PipeError,
  PipeRoutingError,
  PipeValidationError,
} from 'x-pipes';

const success = { success: true };

function buildCheckRun(boundary, check) {
  const graph = pipe();
  graph.then((x) => x, { [boundary]: check }).end();
  return graph.compile();
}

function isValidationError(boundary, cause) {
  return (error) => {
    assert.ok(error instanceof Error);
    assert.ok(error instanceof PipeError);
    assert.equal(error.constructor, PipeValidationError);
    assert.equal(error.name, 'PipeValidationError');
    assert.equal(error.boundary, boundary);
    assert.equal(error.message, `Validation failed at ${boundary}`);
    assert.ok(Object.hasOwn(error, 'cause'));
    assert.ok(Object.is(error.cause, cause));
    return true;
  };
}

function standard(validate) {
  return { '~standard': { validate, vendor: 'test', version: 1 } };
}

test('Ошибки параметров node и then не меняют точки сборки', async () => {
  const graph = pipe();
  const action = (x) => x + 1;
  for (const options of [
    null,
    0,
    {},
    { in: undefined, out: undefined },
    { in: true },
    { out: { '~standard': null } },
    { out: { '~standard': { validate() {}, vendor: 'test', version: 2 } } },
    { out: { '~standard': { validate() {}, vendor: 0, version: 1 } } },
    { out: { '~standard': { validate: 0, vendor: 'test', version: 1 } } },
    {
      in: () => success,
      out: Object.assign(() => success, { '~standard': {} }),
    },
  ]) {
    assert.throws(() => graph.node(action, options), TypeError);
    assert.throws(() => graph.then(action, options), TypeError);
  }
  const [node] = [action].map((fn) => graph.node(fn));
  graph.then(action, undefined).to(node);
  assert.throws(() => graph.compile(), /Edge has no target/);
  node.end();
  assert.equal(await graph.compile().start(0), 2);
});

test('Фиксируются ссылки на проверки, новый validate вызывается с получателем схемы', async () => {
  const input = {};
  const output = {};
  let calls = 0;
  const props = Object.create({
    validate() {
      assert.fail('устаревший метод');
    },
    vendor: 'test',
    version: 1,
  });
  const schema = Object.setPrototypeOf(
    () => assert.fail('приоритет у Standard Schema'),
    Object.create(Function.prototype, { '~standard': { value: props } }),
  );
  const options = Object.assign([], {
    in(original) {
      assert.equal(this, undefined);
      assert.strictEqual(original, input);
      return success;
    },
    out: schema,
  });
  const graph = pipe();
  const node = graph.node((original) => {
    assert.strictEqual(original, input);
    return output;
  }, options);
  graph.map(() => input).to(node);
  node.end();
  options.in = () => assert.fail('ссылка на in уже зафиксирована');
  options.out = () => assert.fail('ссылка на out уже зафиксирована');
  props.validate = function (original) {
    assert.strictEqual(this, props);
    assert.strictEqual(original, output);
    calls += 1;
    return {
      get value() {
        return assert.fail('разобранное значение не читается');
      },
    };
  };
  assert.equal(calls, 0);
  const { start } = graph.compile();
  assert.equal(calls, 0);
  assert.strictEqual(await start(), output);
  assert.equal(calls, 1);
});

test('Функция опций с унаследованными полями принимается сборкой', async () => {
  const options = Object.setPrototypeOf(
    () => assert.fail('объект опций не вызывается'),
    Object.create(Function.prototype, {
      out: { value: () => success },
    }),
  );
  const graph = pipe();
  graph.then((x) => x, options).end();
  assert.equal(await graph.compile().start(1), 1);
});

test('in не вызывает действие при отказе и проверяет каждый вход в узел', async () => {
  const graph = pipe();
  const inputs = [];
  const node = graph.node(
    (x) => {
      inputs.push(x);
      return { kind: x === 0 ? 'retry' : 'done', x };
    },
    {
      in: (x) => (x < 2 ? success : { diagnostics: undefined, success: false }),
    },
  );
  graph.map((x) => x + 1).to(node);
  node
    .branchBy('kind')
    .case('retry')
    .map(({ x }) => x + 1)
    .to(node)
    .case('done')
    .map(({ x }) => x)
    .end()
    .exhaustive();
  const { start } = graph.compile();
  await assert.rejects(start(1), isValidationError('in', undefined));
  assert.deepEqual(inputs, []);
  assert.equal(await start(-1), 1);
  assert.deepEqual(inputs, [0, 1]);
});

test('out проверяет каждый onDone; несоответствие не запускает обычное продолжение', async () => {
  const issues = [{ message: 'invalid' }];
  const checked = { kind: 'first' };
  const trace = [];
  let accepts = true;
  const graph = pipe();
  graph
    .then(() => Promise.resolve(checked), {
      out: standard((value) => {
        assert.strictEqual(value, checked);
        trace.push('out');
        return accepts ? { value: {} } : { issues };
      }),
    })
    .map((value) => {
      assert.strictEqual(value, checked);
      trace.push('map');
      return value;
    })
    .branchBy('kind')
    .case('first')
    .when(() => {
      trace.push('first');
      return false;
    })
    .end()
    .when(() => {
      trace.push('second');
      return true;
    })
    .end()
    .case('last')
    .end()
    .exhaustive();
  const { start } = graph.compile();
  assert.strictEqual(await start(), checked);
  assert.deepEqual(trace, ['out', 'map', 'first', 'second']);
  accepts = false;
  await assert.rejects(start(), isValidationError('out', issues));
  assert.deepEqual(trace, ['out', 'map', 'first', 'second', 'out']);
});

test('Отказ out на прямом ребре пропускает маппер и действие цели', async () => {
  const graph = pipe();
  graph
    .then(() => 0, {
      out: () => ({ diagnostics: undefined, success: false }),
    })
    .map(() => assert.fail('выходной маппер пропущен'))
    .then(() => assert.fail('целевое действие пропущено'))
    .end();
  await assert.rejects(
    graph.compile().start(),
    isValidationError('out', undefined),
  );
});

test('Успех out допускает otherwise и ошибку маршрутизации exhaustive', async () => {
  for (const fallback of ['otherwise', 'exhaustive']) {
    const graph = pipe();
    const trace = [];
    const branch = graph
      .then(() => ({ kind: 'unexpected' }), {
        out: () => {
          trace.push('out');
          return success;
        },
      })
      .map((value) => {
        trace.push('map');
        return { common: value };
      })
      .branchBy('common.kind')
      .case('ready')
      .map(() => assert.fail('плечо не подходит'))
      .end();
    if (fallback === 'otherwise')
      branch
        .otherwise()
        .map(({ common }) => common.kind)
        .end();
    else branch.exhaustive();
    const { start } = graph.compile();
    if (fallback === 'otherwise') assert.equal(await start(), 'unexpected');
    else
      await assert.rejects(start(), {
        message: 'No matching branch for common.kind',
        name: PipeRoutingError.name,
      });
    assert.deepEqual(trace, ['out', 'map']);
  }
});

test('Исключения проверки и чтения вердикта сохраняют исходную причину', async () => {
  const reason = {};
  const fail = () => {
    throw reason;
  };
  for (const boundary of ['in', 'out']) {
    for (const check of [
      fail,
      standard(fail),
      standard(() => Object.defineProperty({}, 'issues', { get: fail })),
      () => Object.defineProperty({}, 'success', { get: fail }),
      () =>
        Object.defineProperty({ success: false }, 'diagnostics', { get: fail }),
    ]) {
      await assert.rejects(buildCheckRun(boundary, check).start(), (error) =>
        Object.is(error, reason),
      );
    }
    await assert.rejects(
      buildCheckRun(boundary, () => {
        throw undefined;
      }).start(),
      (error) => error === undefined,
    );
  }
});

test('Вердикт с then синхронный; читаются только требуемые поля и по одному разу', async () => {
  const reason = null;
  const reads = [];
  const methods = {
    then() {
      assert.fail('then не вызывается');
    },
  };
  const check = () => ({
    ...methods,
    get diagnostics() {
      reads.push('diagnostics');
      return reason;
    },
    get success() {
      reads.push('success');
      return false;
    },
  });
  await assert.rejects(
    buildCheckRun('out', check).start(),
    isValidationError('out', reason),
  );
  const schema = standard(() => ({
    ...methods,
    get issues() {
      reads.push('issues');
      return undefined;
    },
  }));
  assert.equal(await buildCheckRun('out', schema).start(1), 1);
  assert.deepEqual(reads, ['success', 'diagnostics', 'issues']);
});

test('Отказ действия предшествует out', async () => {
  const cause = new Error('action failed');
  const graph = pipe();
  graph
    .then(() => Promise.reject(cause), {
      out: () => assert.fail('out не вызывается'),
    })
    .end();
  await assert.rejects(graph.compile().start(), (error) => error === cause);
});

test('Промис проверки получает подписку в том же стеке без чтения собственного then', async () => {
  const trace = [];
  const result = Promise.reject(new Error('late rejection'));
  Object.defineProperties(result, {
    constructor: {
      get() {
        trace.push('subscribe');
        return Promise;
      },
    },
    then: {
      get() {
        return assert.fail('собственный then не читается');
      },
    },
  });
  const { start } = buildCheckRun('in', () => {
    queueMicrotask(() => trace.push('microtask'));
    return result;
  });
  await assert.rejects(start(), TypeError);
  await setImmediate();
  assert.deepEqual(trace, ['subscribe', 'microtask']);
});

test('Сбой подписки на промис не подменяет исходный TypeError', async () => {
  const result = Promise.resolve();
  let subscribed = false;
  Object.defineProperty(result, 'constructor', {
    get() {
      subscribed = true;
      throw new Error('cannot subscribe');
    },
  });
  await assert.rejects(
    buildCheckRun(
      'out',
      standard(() => result),
    ).start(),
    {
      message: 'Action checks must return a synchronous verdict',
      name: 'TypeError',
    },
  );
  assert.equal(subscribed, true);
});

test('Промис из другого контекста отклоняется до чтения полей вердикта', async () => {
  let reads = 0;
  const result = runInNewContext('Promise.resolve()');
  for (const key of ['success', 'diagnostics', 'issues']) {
    Object.defineProperty(result, key, {
      get() {
        reads += 1;
        throw new Error('unexpected getter');
      },
    });
  }
  await assert.rejects(buildCheckRun('in', () => result).start(), TypeError);
  await assert.rejects(
    buildCheckRun(
      'out',
      standard(() => result),
    ).start(),
    TypeError,
  );
  assert.equal(reads, 0);
});
