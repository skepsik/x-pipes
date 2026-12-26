import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ActionOptions, CheckResult, Node } from 'x-pipes';
import { z } from 'zod';
import { pipe } from 'x-pipes';

type Eq<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type OK<T extends true> = T;

const g = pipe<'ok', number>();
const text = z.string();
const num = z.number();
const parsed = text.transform((s) => s.length);

const node = g.node(
  (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return x.length;
  },
  { in: text, out: num },
);
g.to(node);
node.end();

g.then(
  (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return x.length;
  },
  { in: text, out: num },
).end();
g.then((x: unknown) => 1 as const, { in: text, out: num })
  .map((x) => {
    type Output = OK<Eq<typeof x, number>>;
    return x;
  })
  .end();

const broad = g.node((x: unknown) => 1, { in: text, out: num });
type Broad = OK<Eq<typeof broad, Node<string, number, number>>>;

g.node((x) => x.length, { in: text, out: undefined }).end();
g.then((x) => x.length, { in: text, out: undefined }).end();
g.node(() => 1, { in: undefined, out: num }).end();
g.then((x) => x.length, { in: undefined, out: num }).end();

g.node(() => '42', { out: parsed })
  .map((x) => {
    type Output = OK<Eq<typeof x, string>>;
    return x.length;
  })
  .end();
const std: StandardSchemaV1<string, number> = parsed;
g.then((x) => x, { out: std }).to(node);

g.node(
  (x) => {
    type Input = OK<Eq<typeof x, unknown>>;
    return 42;
  },
  { out: num },
).end();

g.then(
  async (x) => {
    type Input = OK<Eq<typeof x, 'ok'>>;
    return x.length;
  },
  {
    out: (x) => {
      type Output = OK<Eq<typeof x, number>>;
      return x ? { success: true } : { success: false, diagnostics: 'empty' };
    },
  },
).end();

g.node((x: string) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return { success: true };
  },
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: false, diagnostics: undefined };
  },
}).end();
g.then((x) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, 'ok'>>;
    return { success: true };
  },
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: true };
  },
}).end();
g.then((x) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, 'ok'>>;
    return { success: true };
  },
}).end();
g.node((x: string) => x.length, { in: () => ({ success: true }) }).end();
g.node((x) => x.length, {
  in: text,
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: true };
  },
}).end();
g.then((x) => x.length, {
  in: text,
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: true };
  },
}).end();

const voidNode = pipe<void, void>().node(() => {}, { out: z.void() });
type Void = OK<Eq<typeof voidNode, Node<unknown, void, void>>>;
pipe<void, void>()
  .then(() => {}, { out: z.void() })
  .end();
g.node(() => 42 as const, { out: () => ({ success: true }) })
  .map((x) => {
    type Output = OK<Eq<typeof x, 42>>;
    return x;
  })
  .end();
const union = z.union([text, num]);
g.node(async () => 42, { out: union })
  .map((x) => {
    type Output = OK<Eq<typeof x, number | string>>;
    return Number(x);
  })
  .end();

const opts = { in: text, out: num } satisfies ActionOptions<string, number>;
g.then((x) => x.length, opts).end();
const check = (v: number): CheckResult<string> =>
  v ? { success: true } : { success: false, diagnostics: 'empty' };
g.node((x: string) => x.length, { out: check }).end();
g.then((x) => x.length, { out: check }).end();
const optionsArray = Object.assign([], opts);
const optionsFunction = Object.assign(() => {}, opts);
g.node((x) => x.length, optionsArray).end();
g.then((x) => x.length, optionsFunction).end();
g.node((x: string) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return { success: true };
  },
  out: num,
}).end();
g.then((x) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, 'ok'>>;
    return { success: true };
  },
  out: num,
}).end();

const callable = Object.assign(() => ({ success: true as const }), {
  '~standard': num['~standard'],
});
g.node(() => 1, { out: callable }).end();
const unknownSchema: StandardSchemaV1 = parsed;
g.node(() => 1, { out: unknownSchema })
  .map((x) => {
    type Output = OK<Eq<typeof x, unknown>>;
    return 42;
  })
  .end();

const actions = [(x: string) => x.length];
const nodes = actions.map((action) => g.node(action));
type Nodes = OK<Eq<typeof nodes, Node<string, number, number>[]>>;
const explicit = g.node<string, number>((x) => x.length);
type Explicit = OK<Eq<typeof explicit, Node<string, number, number>>>;
g.node<string, number>((x) => x.length, undefined).end();
g.then<number>((x) => x.length).end();
g.then<number>((x) => x.length, undefined).end();
const implicit = g.node((x: string) => x.length);
type Implicit = OK<Eq<typeof implicit, typeof explicit>>;
const implicitThen = g.then((x) => x.length);
type ImplicitThen = OK<
  Eq<typeof implicitThen, ReturnType<typeof g.then<number>>>
>;

const badSource = pipe<number, number>();
// @ts-expect-error число не входит в тип входа схемы
badSource.to(node);
// @ts-expect-error число не входит в тип входа схемы, хотя действие его принимает
badSource.then((x: unknown) => 1, { in: text, out: num });
// @ts-expect-error параметр действия уже, чем вход схемы
g.node((x: 'ok') => 1, { in: text, out: num });
// @ts-expect-error параметр действия уже, чем вход схемы
g.then((x: 'ok') => 1, { in: text });
// @ts-expect-error вся совокупность вариантов выхода должна быть совместима
g.node(() => (Math.random() ? 42 : 'x'), { out: num });
// @ts-expect-error число не присваивается void
g.node(() => 42, { out: z.void() });
// @ts-expect-error void не присваивается числу
g.then(() => {}, { out: num });
// @ts-expect-error правила Standard Schema действуют и для вызываемых схем
g.node(() => '42', { out: callable });
// @ts-expect-error опции должны задавать проверку
g.node(() => 1, {});
// @ts-expect-error опции должны задавать проверку
g.then(() => 1, { in: undefined, out: undefined });
// @ts-expect-error несовместимая пользовательская проверка
g.then(() => 1, { out: (x: string) => ({ success: true }) });
// @ts-expect-error промис не является вердиктом пользовательской функции
g.node(() => 1, { out: async () => ({ success: true }) });
// @ts-expect-error вторым аргументом идут опции, а не индекс
g.node(actions[0], 0);
g.node(
  // @ts-expect-error несовместимый выход диагностируется на действии
  () => '42',
  { out: num },
);
g.then(
  // @ts-expect-error несовместимый асинхронный выход диагностируется на действии
  async (x) => x.toUpperCase(),
  { in: text, out: num },
);
g.node(
  // @ts-expect-error пользовательская проверка входа не снимает ограничение выхода
  (x: string) => x,
  { in: () => ({ success: true }), out: num },
);
