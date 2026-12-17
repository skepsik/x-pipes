import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

// ESM-вход XState реэкспортирует CJS. Подставляем делегаты при загрузке,
// чтобы подменять вызовы на границе без тестовых параметров у пакета.
const xstate = createRequire(import.meta.url)('xstate');
const { createActor, setup } = xstate;
const engine = { createActor, setup };
xstate.setup = (...args) => engine.setup(...args);
xstate.createActor = (...args) => engine.createActor(...args);
const { pipe, PipeEngineError, PipeError, PipeFailure } =
  await import('x-pipes');
xstate.setup = setup;
xstate.createActor = createActor;

function buildIdentity() {
  const graph = pipe();
  graph.end();
  return graph.compile();
}

function isEngineError(operation, cause) {
  return (error) =>
    error instanceof PipeEngineError &&
    error.message === `Pipeline engine failed during ${operation}` &&
    Object.is(error.cause, cause);
}

function isReason(reason) {
  return (error) => Object.is(error, reason);
}

function observeErrorChannel(t) {
  let observer;
  let notifications = 0;
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    const subscribe = actor.subscribe.bind(actor);
    actor.subscribe = (registered) => {
      observer = registered;
      return subscribe({
        ...registered,
        error(cause) {
          notifications += 1;
          registered.error(cause);
        },
      });
    };
    return actor;
  });
  return {
    fail: (cause) => observer.error(cause),
    get notifications() {
      return notifications;
    },
  };
}

test('Публичные классы сохраняют имена, наследование, сообщения и ErrorOptions', () => {
  const cause = {};
  const base = new PipeError('user message', { cause });
  assert.ok(base instanceof PipeError);
  assert.ok(base instanceof Error);
  assert.equal(base.name, 'PipeError');
  assert.equal(base.message, 'user message');
  assert.ok(Object.is(base.cause, cause));
  assert.equal(Object.hasOwn(new PipeError('no cause'), 'cause'), false);

  const failure = new PipeFailure(undefined);
  assert.ok(failure instanceof PipeFailure);
  assert.ok(failure instanceof PipeError);
  assert.ok(failure instanceof Error);
  assert.equal(failure.name, 'PipeFailure');
  assert.equal(failure.message, 'Pipeline failed');
  assert.ok(Object.hasOwn(failure, 'cause'));
  assert.ok(Object.is(failure.cause, undefined));
  assert.equal(new PipeFailure('reason').message, 'reason');

  for (const [operation, reason] of [
    ['compile', cause],
    ['start', undefined],
  ]) {
    const error = new PipeEngineError(operation, reason);
    assert.ok(error instanceof PipeError);
    assert.ok(error instanceof Error);
    assert.equal(error.name, 'PipeEngineError');
    assert.ok(isEngineError(operation, reason)(error));
    assert.ok(Object.hasOwn(error, 'cause'));
  }
});

test('Структурная ошибка остаётся синхронной, сбой построения машины допускает повторную компиляцию', async (t) => {
  const cause = {};
  let builds = 0;
  t.mock.method(engine, 'setup', (...args) => {
    const configured = setup(...args);
    const createMachine = configured.createMachine.bind(configured);
    configured.createMachine = (...args) => {
      if (++builds === 1) throw cause;
      return createMachine(...args);
    };
    return configured;
  });

  const graph = pipe();
  const tail = graph.then((n) => n + 1);
  assert.throws(
    () => graph.compile(),
    (error) =>
      error instanceof Error &&
      !(error instanceof PipeError) &&
      error.message === 'Edge has no target',
  );
  assert.equal(builds, 0);
  tail.end();
  assert.throws(() => graph.compile(), isEngineError('compile', cause));
  assert.equal(await graph.compile().start(3), 4);
  assert.equal(builds, 2);
});

test('Конфигурация ветвления использует гварды и assign на упорядоченных invoke.onDone', async (t) => {
  let config;
  t.mock.method(engine, 'createActor', (machine, options) => {
    config = machine.config;
    return createActor(machine, options);
  });

  for (const exhaustive of [false, true]) {
    const graph = pipe();
    const source = graph.node((value) => value);
    graph.to(source);
    const cases = source
      .branchBy('kind')
      .case('retry')
      .when(({ n }) => n > 0)
      .map(({ kind, n }) => ({ kind, n: n - 1 }))
      .to(source)
      .when(() => true)
      .map(() => 'done')
      .end();
    if (exhaustive) cases.exhaustive();
    else cases.otherwise().end();
    assert.equal(await graph.compile().start({ kind: 'retry', n: 1 }), 'done');

    const sourceKey = config.initial.target;
    const state = config.states[sourceKey];
    assert.deepEqual(Object.keys(config.states), [sourceKey, 'final']);
    assert.equal(config.always, undefined);
    assert.equal(state.always, undefined);
    const transitions = state.invoke.onDone;
    assert.ok(Array.isArray(transitions));
    assert.equal(transitions.length, 3);
    assert.equal(transitions[0].target, sourceKey);
    assert.equal(transitions[0].reenter, true);
    assert.equal(transitions[1].target, 'final');
    assert.equal(transitions[2].target, 'final');
    assert.equal(typeof transitions[0].guard, 'function');
    assert.equal(typeof transitions[1].guard, 'function');
    assert.equal(transitions[2].guard, undefined);
    for (const transition of transitions)
      assert.equal(transition.actions.type, 'xstate.assign');
  }
});

test('Канал ошибки актора не заменяет зарегистрированный отказ гварда с undefined', async (t) => {
  const cause = new Error('engine cause');
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    const subscribe = actor.subscribe.bind(actor);
    actor.subscribe = (observer) =>
      subscribe({ ...observer, error: () => observer.error(cause) });
    return actor;
  });
  const graph = pipe();
  graph
    .then(() => ({ kind: 'ready' }))
    .branchBy('kind')
    .case('ready')
    .when(() => {
      throw undefined;
    })
    .end()
    .exhaustive();
  await assert.rejects(graph.compile().start(), isReason(undefined));
});

test('Синхронный сбой создания актора отклоняет промис старта', async (t) => {
  const cause = {};
  t.mock.method(engine, 'createActor', (machine, options) =>
    createActor(machine, {
      ...options,
      inspect() {
        throw cause;
      },
    }),
  );
  const result = buildIdentity().start(1);
  assert.ok(result instanceof Promise);
  await assert.rejects(result, isEngineError('start', cause));
});

test('Синхронный сбой подписки отклоняет промис и не запускает действие', async (t) => {
  const cause = undefined;
  let calls = 0;
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    actor.subscribe = () => {
      throw cause;
    };
    return actor;
  });
  const graph = pipe();
  graph
    .then(() => {
      calls += 1;
    })
    .end();
  const result = graph.compile().start();
  assert.ok(result instanceof Promise);
  await assert.rejects(result, isEngineError('start', cause));
  assert.equal(calls, 0);
});

test('Сбой запуска до уведомления сохраняет уже зарегистрированный бросок начального маппера', async (t) => {
  const cause = {};
  t.mock.method(engine, 'createActor', (machine, options) =>
    createActor(machine, {
      ...options,
      inspect(event) {
        if (event.type === '@xstate.event') throw cause;
      },
    }),
  );
  const graph = pipe();
  graph
    .map((fails) => {
      if (fails) throw undefined;
      return fails;
    })
    .end();
  const { start } = graph.compile();
  await assert.rejects(start(true), isReason(undefined));
  await assert.rejects(start(false), isEngineError('start', cause));
});

test('Сбой запуска до уведомления сохраняет уже зарегистрированный PipeFailure начального ребра', async (t) => {
  const engineCause = {};
  const input = {};
  let starts = 0;
  t.mock.method(engine, 'createActor', (machine, options) =>
    createActor(machine, {
      ...options,
      inspect(event) {
        if (event.type !== '@xstate.event') return;
        starts += 1;
        throw engineCause;
      },
    }),
  );
  const graph = pipe();
  graph.fail();
  await assert.rejects(
    graph.compile().start(input),
    (error) => error instanceof PipeFailure && Object.is(error.cause, input),
  );
  assert.equal(starts, 1);
});

test('Канал ошибки корневого актора без записи отдаёт PipeEngineError', async (t) => {
  const cause = new PipeError('engine cause');
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    machine.transition = () => {
      throw cause;
    };
    return actor;
  });
  const graph = pipe();
  graph.then(() => 1).end();
  await assert.rejects(graph.compile().start(), isEngineError('start', cause));
});

test('Бросок действия выигрывает у синхронного сбоя запуска до доставки ошибки invoke', async (t) => {
  const reason = new PipeError('action');
  const cause = {};
  let calls = 0;
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    const start = actor.start.bind(actor);
    actor.start = () => {
      start();
      throw cause;
    };
    return actor;
  });
  const graph = pipe();
  graph
    .then(() => {
      calls += 1;
      throw reason;
    })
    .map(() => assert.fail('Вызван маппер'))
    .end();
  await assert.rejects(graph.compile().start(), isReason(reason));
  assert.equal(calls, 1);
});

test('Для асинхронного отказа действия важен порядок регистрации, а не доставка ошибки invoke', async (t) => {
  const channel = observeErrorChannel(t);
  const actionError = null;
  const engineError = {};
  let mapped = 0;
  for (const terminal of ['end', 'fail']) {
    const graph = pipe();
    graph
      .then((result) => result)
      .map(() => {
        mapped += 1;
      })
      [terminal]();
    const { start } = graph.compile();

    for (const actionFirst of [false, true]) {
      const run = start(Promise.reject(actionError));
      if (actionFirst) await Promise.resolve();
      assert.equal(channel.notifications, 0);
      channel.fail(engineError);
      await assert.rejects(
        run,
        actionFirst
          ? isReason(actionError)
          : isEngineError('start', engineError),
      );
      await setImmediate();
      assert.equal(channel.notifications, 0);
      assert.equal(mapped, 0);
    }
  }
});

test('Отказ при повторном разрешении результата регистрируется до доставки ошибки invoke', async (t) => {
  const reason = {};
  const cause = {};
  let reads = 0;
  let engineFailures = 0;
  t.mock.method(engine, 'createActor', (machine, options) => {
    machine.transition = () => {
      engineFailures += 1;
      throw cause;
    };
    return createActor(machine, options);
  });
  const value = {
    get then() {
      if (++reads === 2) throw reason;
      return undefined;
    },
  };
  const graph = pipe();
  graph
    .then(() => value)
    .map(() => assert.fail('Вызван маппер'))
    .end();
  await assert.rejects(graph.compile().start(), isReason(reason));
  assert.equal(reads, 2);
  assert.equal(engineFailures, 1);
});

test('После ошибки движка успешное завершение начатого действия не продолжает прогон', async (t) => {
  const channel = observeErrorChannel(t);
  const cause = {};
  let started = 0;
  let mapped = 0;
  let continued = 0;
  const { promise, resolve } = Promise.withResolvers();
  const graph = pipe();
  graph
    .then(() => {
      started += 1;
      return promise;
    })
    .map(() => {
      mapped += 1;
    })
    .then(() => {
      continued += 1;
    })
    .end();
  const run = graph.compile().start();
  assert.equal(started, 1);
  channel.fail(cause);
  await assert.rejects(run, isEngineError('start', cause));
  resolve(1);
  await setImmediate();
  assert.equal(mapped, 0);
  assert.equal(continued, 0);
});

test('Синхронное complete не читает выход до нормального возврата из actor.start()', async (t) => {
  const cause = {};
  const rejection = {};
  const trace = [];
  let throws = true;
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    const subscribe = actor.subscribe.bind(actor);
    const getSnapshot = actor.getSnapshot.bind(actor);
    const start = actor.start.bind(actor);
    let completed = false;
    actor.subscribe = (observer) =>
      subscribe({
        ...observer,
        complete() {
          trace.push('complete');
          completed = true;
          observer.complete();
        },
      });
    actor.getSnapshot = () => {
      if (completed) trace.push('output');
      return getSnapshot();
    };
    actor.start = () => {
      start();
      if (throws) throw cause;
      trace.push('return');
    };
    return actor;
  });

  const output = {
    get then() {
      trace.push('then');
      return (_resolve, reject) => reject(rejection);
    },
  };
  const { start } = buildIdentity();
  await assert.rejects(start(output), isEngineError('start', cause));
  assert.deepEqual(trace, ['complete']);

  throws = false;
  trace.length = 0;
  await assert.rejects(start(output), isReason(rejection));
  assert.deepEqual(trace, ['complete', 'return', 'output', 'then']);
});

test('Сбой чтения снимка охвачен границей при синхронном и позднем complete', async (t) => {
  const cause = {};
  t.mock.method(engine, 'createActor', (machine, options) => {
    const actor = createActor(machine, options);
    const subscribe = actor.subscribe.bind(actor);
    actor.subscribe = (observer) =>
      subscribe({
        ...observer,
        complete() {
          actor.getSnapshot = () => {
            throw cause;
          };
          observer.complete();
        },
      });
    return actor;
  });
  await assert.rejects(buildIdentity().start(1), isEngineError('start', cause));

  const graph = pipe();
  graph.then(() => 1).end();
  await assert.rejects(graph.compile().start(), isEngineError('start', cause));
});
