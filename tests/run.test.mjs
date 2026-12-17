import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pipe, PipeError, PipeFailure } from 'x-pipes';

test('fail на входе отклоняет промис, сохраняя значение ребра без преобразований', async () => {
  const graph = pipe();
  graph.fail();
  const { start } = graph.compile();
  const object = {
    get message() {
      return assert.fail('Прочитано message причины');
    },
    get then() {
      return assert.fail('Прочитано then причины');
    },
    toString() {
      assert.fail('Причина приведена к строке');
    },
  };
  for (const cause of [
    'reason',
    '',
    object,
    undefined,
    null,
    false,
    0,
    -0,
    NaN,
  ]) {
    await assert.rejects(start(cause), (error) => {
      assert.ok(error instanceof PipeFailure);
      assert.ok(error instanceof PipeError);
      assert.equal(
        error.message,
        typeof cause === 'string' ? cause : 'Pipeline failed',
      );
      assert.ok(Object.is(error.cause, cause));
      return true;
    });
  }
});

test('fail после then или to получает завершённый результат действия', async () => {
  const cause = {};
  const action = () => Promise.resolve(cause);
  const inline = pipe();
  inline.then(action).fail();
  const named = pipe();
  const node = named.node(action);
  named.to(node);
  node.fail();

  for (const graph of [inline, named]) {
    await assert.rejects(
      graph.compile().start('input'),
      (error) => error instanceof PipeFailure && Object.is(error.cause, cause),
    );
  }
});

test('Мапперы ребра fail идут по порядку и сохраняют в cause сам промис', async () => {
  for (const useEntry of [true, false]) {
    const graph = pipe();
    const calls = [];
    const first = Promise.resolve(7);
    const last = Promise.resolve(8);
    last.then = () => assert.fail('Прочитано значение промиса маппера');
    const source = useEntry
      ? graph
      : graph.then((input) => Promise.resolve(input + 1));
    source
      .map((value) => {
        calls.push(value);
        return first;
      })
      .map((value) => {
        calls.push(value);
        return last;
      })
      .fail();

    await graph
      .compile()
      .start(3)
      .then(
        () => assert.fail('Ожидался отказ'),
        (error) => {
          assert.ok(error instanceof PipeFailure);
          assert.ok(Object.is(error.cause, last));
        },
      );
    assert.deepEqual(calls, [useEntry ? 3 : 4, first]);
  }
});

test('Бросок маппера сохраняет исходную причину и останавливает цепочку до fail', async () => {
  for (const useEntry of [true, false]) {
    const graph = pipe();
    let calls = 0;
    const source = useEntry ? graph : graph.then((value) => value);
    source
      .map(() => {
        throw undefined;
      })
      .map(() => {
        calls += 1;
      })
      .fail();
    await assert.rejects(graph.compile().start(1), (error) =>
      Object.is(error, undefined),
    );
    assert.equal(calls, 0);
  }
});

test('Явные отказы параллельных прогонов сохраняют свои причины', async () => {
  const graph = pipe();
  graph.then((pending) => pending).fail();
  const { start } = graph.compile();
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const seen = [];
  const runs = [first, second].map(({ promise }) =>
    start(promise).then(
      () => assert.fail('Ожидался отказ'),
      (error) => {
        seen.push(error);
      },
    ),
  );

  second.resolve(false);
  await runs[1];
  first.resolve(undefined);
  await runs[0];
  assert.ok(seen.every((error) => error instanceof PipeFailure));
  assert.notEqual(seen[0], seen[1]);
  assert.deepEqual(
    seen.map((error) => error.cause),
    [false, undefined],
  );
});

test('Бросок PipeFailure сохраняет экземпляр, а fail над ним создаёт новый', async () => {
  const reason = new PipeFailure('action');
  const throwing = pipe();
  throwing
    .then(() => {
      throw reason;
    })
    .fail();
  await assert.rejects(throwing.compile().start(), (error) =>
    Object.is(error, reason),
  );

  const explicit = pipe();
  explicit.fail();
  await assert.rejects(
    explicit.compile().start(reason),
    (error) =>
      error instanceof PipeFailure &&
      error !== reason &&
      Object.is(error.cause, reason),
  );
});

test('Выход без действий разрешает промис значением слота', async () => {
  const mapped = pipe();
  mapped.map(String).end();
  assert.equal(await mapped.compile().start(7), '7');

  const identity = pipe();
  identity.end();
  const definition = identity.compile();
  assert.equal('transition' in definition, false);
  const { start } = definition;
  const value = { n: 1 };
  const reason = {};
  const result = start(7);
  assert.ok(result instanceof Promise);
  assert.equal(await result, 7);
  assert.equal(await start(Promise.resolve(value)), value);
  await assert.rejects(
    start(Promise.reject(reason)),
    (error) => error === reason,
  );
  await assert.rejects(
    start({
      get then() {
        throw reason;
      },
    }),
    (error) => error === reason,
  );
  assert.equal(await start({ then: (resolve) => resolve(7) }), 7);

  const nonCallableThen = { then: 7 };
  assert.equal(await start(nonCallableThen), nonCallableThen);
});

test('Мапперы выполняются по порядку, действие получает промис, его результат ожидается', async () => {
  const calls = [];
  const graph = pipe();
  const input = Promise.resolve(4);
  const mapped = Promise.resolve(8);
  let release;
  const result = new Promise((resolve) => {
    release = resolve;
  });
  graph
    .map((value) => {
      calls.push('first map');
      assert.equal(value, input);
      return mapped;
    })
    .map((value) => {
      calls.push('second map');
      assert.equal(value, mapped);
      return value;
    })
    .then((value) => {
      calls.push('action');
      assert.equal(value, mapped);
      return result;
    })
    .map((value) => {
      calls.push('final map');
      assert.equal(value, 9);
      return Promise.resolve(10);
    })
    .end();

  const { start } = graph.compile();
  assert.deepEqual(calls, []);
  const run = start(input);
  assert.deepEqual(calls, ['first map', 'second map', 'action']);
  release(9);
  assert.equal(await run, 10);
  assert.deepEqual(calls, ['first map', 'second map', 'action', 'final map']);
});

test('Начальное ребро передаёт исходный промис адресуемому узлу', async () => {
  const graph = pipe();
  const input = Promise.resolve(1);
  const node = graph.node((value) => {
    assert.equal(value, input);
    return value;
  });
  graph.to(node);
  node.end();
  assert.equal(await graph.compile().start(input), 1);
});

test('Повторное чтение then при разрешении промиса адаптера может отклонить прогон', async () => {
  const reason = {};
  let reads = 0;
  const value = {
    get then() {
      reads += 1;
      if (reads > 1) throw reason;
      return undefined;
    },
  };
  const graph = pipe();
  graph
    .then(() => value)
    .map(() => assert.fail('Вызван маппер'))
    .end();

  await assert.rejects(graph.compile().start(), (error) => error === reason);
  assert.equal(reads, 2);
});

test('await в адаптере действия не вызывает собственный then нативного промиса', async () => {
  const result = Promise.resolve(7);
  result.then = () => {
    throw new Error('Вызван собственный then');
  };
  const graph = pipe();
  graph
    .then(() => result)
    .map((n) => n + 1)
    .end();

  assert.equal(await graph.compile().start(), 8);
});

test('Финальный слот разрешает промис по фактическому then значения', async () => {
  const reason = {};
  const input = Promise.resolve(7);
  input.then = () => {
    throw reason;
  };
  const graph = pipe();
  graph.end();

  await assert.rejects(
    graph.compile().start(input),
    (error) => error === reason,
  );
});

test('Отказом действия становится его исключение или его промис, не входной промис', async () => {
  const reason = {};
  for (const action of [
    () => {
      throw reason;
    },
    () => Promise.reject(reason),
  ]) {
    const graph = pipe();
    const input = Promise.reject({});
    input.catch(() => {});
    let thenCalls = 0;
    input.then = (...args) => {
      thenCalls += 1;
      return Promise.prototype.then.call(input, ...args);
    };

    graph
      .then((value) => {
        assert.equal(value, input);
        return action();
      })
      .map(() => assert.fail('Вызван маппер'))
      .then(() => assert.fail('Вызвано следующее действие'))
      .end();
    await assert.rejects(
      graph.compile().start(input),
      (error) => error === reason,
    );
    assert.equal(thenCalls, 0);
  }
});

test('Бросок маппера пропускает оставшиеся мапперы и действие цели', async () => {
  for (const reason of [undefined, null, {}, new PipeError('mapper')]) {
    for (const useEntry of [true, false]) {
      const graph = pipe();
      let calls = 0;
      const target = graph.node(() => {
        calls += 1;
      });
      target.end();
      const source = useEntry ? graph : graph.then((n) => n);
      source
        .map(() => {
          throw reason;
        })
        .map(() => {
          calls += 1;
        })
        .to(target);
      await assert.rejects(graph.compile().start(1), (error) =>
        Object.is(error, reason),
      );
      assert.equal(calls, 0);
    }
  }
});

test('Два параллельных прогона сохраняют свои причины в обратном порядке завершения', async () => {
  const graph = pipe();
  graph.then((result) => result).end();
  const { start } = graph.compile();
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const reason = {};
  const firstRun = start(first.promise);
  const secondRun = start(second.promise);

  second.reject(undefined);
  await assert.rejects(secondRun, (error) => Object.is(error, undefined));
  first.reject(reason);
  await assert.rejects(firstRun, (error) => Object.is(error, reason));
  assert.equal(await start(1), 1);
});

test('Сходящееся обратное ребро снова вызывает первый узел с новым входом', async () => {
  const graph = pipe();
  const inputs = [];
  const reason = {};
  const first = graph.node((n) => {
    inputs.push(n);
    if (inputs.length === 2) throw reason;
    return n + 1;
  });
  const second = graph.node((n) => n * 2);
  graph.to(first);
  first.to(second);
  second.map((n) => n + 3).to(first);

  await assert.rejects(graph.compile().start(3), (error) => error === reason);
  assert.deepEqual(inputs, [3, 11]);
});

test('Саморебро заново вызывает действие со значением перехода', async () => {
  const graph = pipe();
  const reason = {};
  const inputs = [];
  const node = graph.node((n) => {
    inputs.push(n);
    if (inputs.length === 2) throw reason;
    return n + 1;
  });
  graph.to(node);
  node.map((n) => n * 2).to(node);

  await assert.rejects(graph.compile().start(3), (error) => error === reason);
  assert.deepEqual(inputs, [3, 8]);
});

test('Одно определение запускает независимые прогоны без копирования входа', async () => {
  const graph = pipe();
  const releases = [];
  graph
    .then((shared) => {
      const n = ++shared.n;
      return new Promise((resolve) => {
        releases.push(() => resolve(n));
      });
    })
    .then((n) => n * 10)
    .end();

  const shared = { n: 0 };
  const { start } = graph.compile();
  const first = start(shared);
  const second = start(shared);
  assert.equal(shared.n, 2);
  releases[1]();
  assert.equal(await second, 20);
  releases[0]();
  assert.equal(await first, 10);
  const third = start(shared);
  releases[2]();
  assert.equal(await third, 30);
});
