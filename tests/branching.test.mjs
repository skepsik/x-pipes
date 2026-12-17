import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pipe, PipeError, PipeFailure, PipeRoutingError } from 'x-pipes';

test('Прямое продолжение и ветвление занимают одну точку выхода действия', async () => {
  const graph = pipe();
  const source = graph.then((value) => value);
  source.map((value) => value).end();
  assert.throws(() => source.branchBy('kind'), /already been used/);
  const input = { kind: 'ready' };
  assert.equal(await graph.compile().start(input), input);

  const branching = pipe();
  const node = branching.node((value) => value);
  const cases = node.branchBy('kind');
  for (const use of [
    () => node.branchBy('kind'),
    () => node.map(String),
    () => node.then(String),
    () => node.to(node),
    () => node.end(),
    () => node.fail(),
  ]) {
    assert.throws(use, /already been used/);
  }
  branching.to(node);
  cases.case('ready').end().exhaustive();
  assert.equal(await branching.compile().start(input), input);
});

test('Невалидный путь, литерал или чужая цель не занимают точку сборки', async () => {
  const graph = pipe();
  const source = graph.then((value) => value);
  const target = graph.node(String);
  target.end();
  const foreign = pipe().node(String);
  for (const path of [1, '', '.kind', 'common.', 'common..kind']) {
    assert.throws(() => source.branchBy(path), /Branch path/);
  }
  const cases = source.branchBy('kind');
  assert.throws(() => cases.case(1), /must be a string/);
  const first = cases.case('');
  assert.throws(() => cases.case(''), /already been used/);
  assert.throws(() => first.to(foreign), /another graph/);
  const guarded = first.when(() => true);
  assert.throws(() => first.fail(), /already been used/);
  const combined = guarded.andWhen(() => true);
  assert.throws(() => guarded.andWhen(() => true), /already been used/);
  const mapped = combined.map(() => 'empty');
  assert.throws(() => combined.end(), /already been used/);
  assert.throws(() => mapped.to(foreign), /another graph/);
  const next = mapped.to(target);
  assert.throws(() => mapped.end(), /already been used/);
  assert.throws(() => next.case(''), /Duplicate case literal/);
  const last = next
    .case('a.b')
    .map(() => 'dots')
    .end();
  assert.throws(() => next.when(() => true), /already been used/);
  assert.equal(last.exhaustive(), undefined);
  assert.throws(() => last.otherwise(), /already been used/);

  const { start } = graph.compile();
  assert.equal(await start({ kind: '' }), 'empty');
  assert.equal(await start({ kind: 'a.b' }), 'dots');
});

test('compile проверяет даже недостижимое ветвление и допускает исправление', () => {
  const graph = pipe();
  graph.end();
  const unreachable = graph.node((value) => value);
  const cases = unreachable.branchBy('kind');
  assert.throws(() => graph.compile(), /Branch has no cases/);
  const arm = cases.case('ready');
  assert.throws(() => graph.compile(), /Edge has no target/);
  const continuation = arm.end();
  assert.throws(() => graph.compile(), /Branch is not complete/);
  const fallback = continuation.otherwise();
  assert.throws(() => continuation.exhaustive(), /already been used/);
  assert.throws(() => graph.compile(), /Edge has no target/);
  assert.equal(fallback.end(), undefined);
  assert.doesNotThrow(() => graph.compile());
  for (const use of [
    () => unreachable.branchBy('kind'),
    () => cases.case('other'),
    () => arm.end(),
    () => continuation.exhaustive(),
    () => fallback.fail(),
  ]) {
    assert.throws(use, /already compiled/);
  }
});

test('Гварды заново читают путь, останавливаются на первой лжи и выбирают первое плечо', async () => {
  const trace = [];
  const nested = {
    get kind() {
      trace.push('kind');
      return 'ready';
    },
  };
  const input = {
    get common() {
      trace.push('common');
      return nested;
    },
  };
  const promise = Promise.resolve('transport');
  const graph = pipe();
  const target = graph.node((value) => {
    trace.push('target');
    assert.equal(value, promise);
    return 'selected';
  });
  target.end();
  graph
    .then((value) => value)
    .branchBy('common.kind')
    .case('other')
    .map(() => assert.fail('mapper other'))
    .end()
    .case('ready')
    .when(function (value) {
      assert.equal(this, undefined);
      assert.equal(value, input);
      trace.push('when 1');
      return 1;
    })
    .andWhen(function (value) {
      assert.equal(this, undefined);
      assert.equal(value, input);
      trace.push('andWhen 0');
      return 0;
    })
    .andWhen(() => assert.fail('проверка после ложного andWhen'))
    .map(() => assert.fail('mapper first ready'))
    .end()
    .when(() => {
      trace.push('when 0');
      return 0;
    })
    .andWhen(() => assert.fail('проверка после ложного when'))
    .map(() => assert.fail('mapper second ready'))
    .end()
    .when(() => {
      trace.push('when promise');
      return Promise.resolve(false);
    })
    .andWhen(() => {
      trace.push('andWhen 1');
      return 1;
    })
    .map((value) => {
      trace.push('map 1');
      assert.equal(value, input);
      return nested;
    })
    .map((value) => {
      trace.push('map 2');
      assert.equal(value, nested);
      return promise;
    })
    .to(target)
    .when(() => assert.fail('гвард после совпадения'))
    .end()
    .otherwise()
    .map(() => assert.fail('mapper fallback'))
    .end();

  assert.equal(await graph.compile().start(input), 'selected');
  assert.deepEqual(trace, [
    'common',
    'kind',
    'common',
    'kind',
    'when 1',
    'andWhen 0',
    'common',
    'kind',
    'when 0',
    'common',
    'kind',
    'when promise',
    'andWhen 1',
    'map 1',
    'map 2',
    'target',
  ]);
});

function isRoutingError(path) {
  return (error) => {
    assert.ok(error instanceof PipeRoutingError);
    assert.ok(error instanceof PipeError);
    assert.ok(error instanceof Error);
    assert.equal(error.name, 'PipeRoutingError');
    assert.equal(error.message, `No matching branch for ${path}`);
    return true;
  };
}

test('Запасное плечо передаёт исходное значение, exhaustive завершает прогон ошибкой маршрутизации', async () => {
  function build(exhaustive) {
    const graph = pipe();
    const cases = graph
      .then((value) => value)
      .branchBy('common.kind')
      .case('ready')
      .when(() => false)
      .map(() => assert.fail('mapper ready'))
      .end();
    if (exhaustive) assert.equal(cases.exhaustive(), undefined);
    else cases.otherwise().end();
    return graph.compile().start;
  }

  const withFallback = build(false);
  const withoutFallback = build(true);
  for (const value of [
    { common: { kind: 'ready' } },
    { common: { kind: 'unknown' } },
    {},
    null,
  ]) {
    assert.equal(await withFallback(value), value);
    await assert.rejects(withoutFallback(value), isRoutingError('common.kind'));
  }
  const results = await Promise.allSettled([
    withoutFallback({}),
    withoutFallback({}),
  ]);
  assert.notEqual(results[0].reason, results[1].reason);
});

test('Путь читает унаследованные свойства и Proxy.get, но не свойства примитивов', async () => {
  let inheritedReads = 0;
  const inherited = Object.create({
    get 0() {
      inheritedReads++;
      return 'a';
    },
  });
  const accesses = [];
  const proxy = new Proxy(
    { 0: 'a' },
    {
      get(target, key) {
        accesses.push(key);
        return target[key];
      },
      has() {
        assert.fail('гвард отдельно проверил наличие ключа');
      },
    },
  );
  const callable = Object.assign(() => {}, { 0: 'a' });
  const graph = pipe();
  graph
    .then((value) => value)
    .branchBy('common.0')
    .case('a')
    .end()
    .exhaustive();
  const { start } = graph.compile();

  for (const common of [inherited, proxy, callable]) {
    const input = { common };
    assert.equal(await start(input), input);
  }
  assert.equal(inheritedReads, 1);
  assert.deepEqual(accesses, ['0']);
  await assert.rejects(start({ common: 'a' }), isRoutingError('common.0'));
});

test('fail берёт причину с выбранного ребра, включая непосредственный возврат маппера', async () => {
  const graph = pipe();
  const promise = Promise.resolve('value');
  graph
    .then((value) => value)
    .branchBy('kind')
    .case('mapped')
    .map(() => promise)
    .fail()
    .otherwise()
    .fail();
  const { start } = graph.compile();
  const value = { kind: 'other' };
  await assert.rejects(
    start(value),
    (error) => error instanceof PipeFailure && Object.is(error.cause, value),
  );
  await assert.rejects(
    start({ kind: 'mapped' }),
    (error) => error instanceof PipeFailure && Object.is(error.cause, promise),
  );
});

for (const stage of ['path', 'when', 'andWhen', 'map']) {
  test(`Исключение в ${stage} останавливает прогон и сохраняет исходную причину`, async () => {
    const reasons = [
      undefined,
      null,
      {
        get message() {
          return assert.fail('движок прочитал message причины');
        },
      },
    ];
    const trace = [];
    const graph = pipe();
    const target = graph.node(() => {
      trace.push('target');
    });
    target.end();
    graph
      .then((value) => ({
        ...value,
        get kind() {
          trace.push('path');
          if (stage === 'path') throw value.reason;
          return 'ready';
        },
      }))
      .branchBy('kind')
      .case('ready')
      .when((value) => {
        trace.push('when');
        if (stage === 'when') throw value.reason;
        return true;
      })
      .andWhen((value) => {
        trace.push('andWhen');
        if (stage === 'andWhen') throw value.reason;
        return true;
      })
      .map((value) => {
        trace.push('map');
        throw value.reason;
      })
      .map(() => {
        trace.push('later map');
      })
      .to(target)
      .when(() => {
        trace.push('later guard');
        return true;
      })
      .to(target)
      .otherwise()
      .to(target);

    const { start } = graph.compile();
    const stages = ['path', 'when', 'andWhen', 'map'];
    const expected = stages.slice(0, stages.indexOf(stage) + 1);
    for (const reason of reasons) {
      await assert.rejects(start({ reason }), (error) =>
        Object.is(error, reason),
      );
      assert.deepEqual(trace.splice(0), expected);
    }

    const results = await Promise.allSettled(
      reasons.map((reason) => start({ reason })),
    );
    assert.deepEqual(
      results.map((result) => result.status),
      reasons.map(() => 'rejected'),
    );
    for (const [index, result] of results.entries())
      assert.ok(Object.is(result.reason, reasons[index]));
  });
}

test('Самопереход и возврат через узел заново запускают действие, параллельные прогоны изолированы', async () => {
  const traces = new Map();
  const graph = pipe();
  const work = graph.node(async ({ id, n }) => {
    traces.get(id).push(n);
    await Promise.resolve();
    return { id, kind: n > 1 ? 'self' : n === 1 ? 'via' : 'done', n: n - 1 };
  });
  const intermediary = graph.node(({ id }) => {
    traces.get(id).push('via');
    return { id, n: 0 };
  });
  graph.to(work);
  intermediary.to(work);
  work
    .branchBy('kind')
    .case('self')
    .to(work)
    .case('via')
    .to(intermediary)
    .case('done')
    .map(({ id }) => id)
    .end()
    .exhaustive();

  const { start } = graph.compile();
  traces.set('a', []);
  traces.set('b', []);
  assert.deepEqual(
    await Promise.all([start({ id: 'a', n: 3 }), start({ id: 'b', n: 0 })]),
    ['a', 'b'],
  );
  assert.deepEqual(traces.get('a'), [3, 2, 1, 'via', 0]);
  assert.deepEqual(traces.get('b'), [0]);
});

test('Мапперы выхода занимают точки по очереди, а неверный путь оставляет цепочку открытой', async () => {
  const graph = pipe();
  const node = graph.node((value) => value);
  const first = node.map((value) => ({ value }));
  const last = first.map(({ value }) => ({ route: { kind: 'ready' }, value }));
  assert.throws(() => node.branchBy('kind'), /already been used/);
  assert.throws(() => first.branchBy('route.kind'), /already been used/);
  assert.throws(() => first.map(String), /already been used/);
  for (const path of [1, '', 'route..kind']) {
    assert.throws(() => last.branchBy(path), /Branch path/);
  }
  last
    .branchBy('route.kind')
    .case('ready')
    .map((x) => x.value)
    .end()
    .exhaustive();
  for (const use of [
    () => last.branchBy('route.kind'),
    () => last.map(String),
    () => last.then(String),
    () => last.to(node),
    () => last.end(),
    () => last.fail(),
  ]) {
    assert.throws(use, /already been used/);
  }
  graph.to(node);
  assert.equal(await graph.compile().start('result'), 'result');

  const direct = pipe();
  const output = direct
    .then((value) => value)
    .map((value) => value + 1)
    .map((value) => value * 2);
  assert.throws(() => output.branchBy(''), /Branch path/);
  output.then((value) => `${value}`).end();
  assert.throws(() => output.branchBy('kind'), /already been used/);
  assert.equal(await direct.compile().start(2), '6');
});

test('Общие мапперы выполняются один раз и передают один результат гвардам и плечу', async () => {
  const graph = pipe();
  const trace = [];
  const input = { value: 'input' };
  const intermediate = Promise.resolve(input);
  const mapped = {
    get kind() {
      trace.push('path');
      return 'ready';
    },
  };
  graph
    .then((value) => value)
    .map(function (value) {
      assert.equal(this, undefined);
      assert.equal(value, input);
      trace.push('map 1');
      return intermediate;
    })
    .map((value) => {
      assert.equal(value, intermediate);
      trace.push('map 2');
      return mapped;
    })
    .branchBy('kind')
    .case('ready')
    .when((value) => {
      assert.equal(value, mapped);
      trace.push('when 1');
      return false;
    })
    .map(() => assert.fail('маппер первого плеча'))
    .end()
    .when((value) => {
      assert.equal(value, mapped);
      trace.push('when 2');
      return true;
    })
    .andWhen((value) => {
      assert.equal(value, mapped);
      trace.push('andWhen');
      return true;
    })
    .map((value) => {
      assert.equal(value, mapped);
      trace.push('arm map');
      return value;
    })
    .end()
    .otherwise()
    .map(() => assert.fail('маппер запасного плеча'))
    .end();

  assert.equal(await graph.compile().start(input), mapped);
  assert.deepEqual(trace, [
    'map 1',
    'map 2',
    'path',
    'when 1',
    'path',
    'when 2',
    'andWhen',
    'arm map',
  ]);
});

test('После общих мапперов работают otherwise, fail и ошибка маршрутизации', async () => {
  function build(complete) {
    const graph = pipe();
    const branch = graph
      .then((value) => value)
      .map((makeValue) => makeValue())
      .branchBy('kind')
      .case('ready')
      .when(() => false)
      .end()
      .case('fail')
      .map((value) => value.reason)
      .fail();
    complete(branch);
    return graph.compile().start;
  }

  const fallback = build((branch) => branch.otherwise().end());
  const failingFallback = build((branch) => branch.otherwise().fail());
  const exhaustive = build((branch) => branch.exhaustive());
  let calls = 0;
  const mapped = { kind: 'ready' };
  const makeMapped = () => {
    calls++;
    return mapped;
  };
  assert.equal(await fallback(makeMapped), mapped);
  await assert.rejects(
    failingFallback(makeMapped),
    (error) => error instanceof PipeFailure && Object.is(error.cause, mapped),
  );
  await assert.rejects(exhaustive(makeMapped), isRoutingError('kind'));
  assert.equal(calls, 3);
  const reason = Promise.resolve('reason');
  await assert.rejects(
    exhaustive(() => ({ kind: 'fail', reason })),
    (error) => error instanceof PipeFailure && Object.is(error.cause, reason),
  );
  assert.equal(await fallback(() => undefined), undefined);
});

test('Сбой общего маппера прерывает прогон до выбора плеча и сохраняет исходную причину', async () => {
  const trace = [];
  const graph = pipe();
  const target = graph.node(() => {
    trace.push('target');
  });
  target.end();
  graph
    .then((reason) => ({
      get kind() {
        trace.push('path');
        return 'ready';
      },
      reason,
    }))
    .map((value) => value)
    .map((value) => {
      throw value.reason;
    })
    .map((value) => {
      trace.push('later map');
      return value;
    })
    .branchBy('kind')
    .case('ready')
    .when(() => {
      trace.push('when');
      return true;
    })
    .to(target)
    .otherwise()
    .to(target);

  const { start } = graph.compile();
  const objectReason = {
    get message() {
      trace.push('reason.message');
      return 'reason';
    },
  };
  for (const reason of [undefined, null, objectReason]) {
    await assert.rejects(start(reason), (error) => Object.is(error, reason));
    assert.deepEqual(trace, []);
  }
});

test('Мапперы ветвления выполняются заново на самопереходе и отдельно в каждом прогоне', async () => {
  const graph = pipe();
  const work = graph.node(async (value) => value);
  const trace = [];
  graph.to(work);
  work
    .map((value) => {
      trace.push([value.id, value.remaining]);
      return { kind: value.remaining > 0 ? 'again' : 'done', value };
    })
    .branchBy('kind')
    .case('again')
    .map(({ value }) => {
      value.remaining--;
      return value;
    })
    .to(work)
    .case('done')
    .map(({ value }) => value.id)
    .end()
    .exhaustive();

  const { start } = graph.compile();
  assert.deepEqual(
    await Promise.all([
      start({ id: 'a', remaining: 2 }),
      start({ id: 'b', remaining: 0 }),
    ]),
    ['a', 'b'],
  );
  assert.deepEqual(
    trace.filter(([id]) => id === 'a'),
    [
      ['a', 2],
      ['a', 1],
      ['a', 0],
    ],
  );
  assert.deepEqual(
    trace.filter(([id]) => id === 'b'),
    [['b', 0]],
  );
});
