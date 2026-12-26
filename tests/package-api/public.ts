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
node
  .invalidOut()
  .map(({ input, diagnostics }) => {
    type Input = OK<Eq<typeof input, string>>;
    type Issues = OK<
      Eq<typeof diagnostics, StandardSchemaV1.FailureResult['issues']>
    >;
    diagnostics[0]?.path;
    return input;
  })
  .to(node);
node.end();

g.then(
  (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return x.length;
  },
  { in: text, out: num },
).end();
const wideThen = g.then((x: unknown) => 1 as const, { in: text, out: num });
wideThen
  .invalidOut()
  .map(({ input, diagnostics }) => {
    type Input = OK<Eq<typeof input, string>>;
    diagnostics[0]?.path;
    return input.length;
  })
  .end();
wideThen
  .map((x) => {
    type Output = OK<Eq<typeof x, number>>;
    return x;
  })
  .end();

const broad = g.node((x: unknown) => 1, { in: text, out: num });
const _broadNode: Node<string, number, number> = broad;
broad
  .invalidOut()
  .map((value) => {
    type Input = OK<Eq<typeof value.input, string>>;
    return 0;
  })
  .end();

const inputOnlyNode = g.node((x) => x.length, { in: text, out: undefined });
inputOnlyNode.end();
const inputOnlyThen = g.then((x) => x.length, { in: text, out: undefined });
inputOnlyThen.end();
const noOptions = g.node((x: string) => x.length);
noOptions.end();
g.node(() => 1, { in: undefined, out: num }).end();
g.then((x) => x.length, { in: undefined, out: num }).end();
g.node((x: string) => x.length, {
  in: text,
  out: undefined,
  retryOut: undefined,
}).end();
g.then((x) => x.length, { in: text, retryOut: undefined }).end();
const retried = g.then((x) => x.length, { out: num, retryOut: 1 });
retried
  .invalidOut()
  .map(({ input }) => {
    type Input = OK<Eq<typeof input, 'ok'>>;
    return input.length;
  })
  .end();
retried
  .map((x) => {
    type Output = OK<Eq<typeof x, number>>;
    return x;
  })
  .end();
g.node((x: string) => x.length, { out: num, retryOut: 0 }).end();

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
const _voidNode: Node<unknown, void, void> = voidNode;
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
// @ts-expect-error retryOut требует out
g.node(() => 1, { retryOut: 0 });
// @ts-expect-error retryOut требует out
g.node((x: string) => 1, { in: text, retryOut: 0 });
// @ts-expect-error лимит должен быть числом
g.node(() => 1, { out: num, retryOut: '1' });
// @ts-expect-error retryOut требует out
g.then((x) => x.length, { in: text, retryOut: 1 });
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
g.then(
  async (x) => {
    type Input = OK<Eq<typeof x, 'ok'>>;
    return x.length;
  },
  {
    out: (n) => {
      type Output = OK<Eq<typeof n, number>>;
      return n
        ? { success: true }
        : { success: false, diagnostics: { code: 1 } };
    },
  },
)
  .invalidOut()
  .map(({ input, diagnostics }) => {
    type Diagnostics = OK<Eq<typeof diagnostics, { code: number }>>;
    type Input = OK<Eq<typeof input, 'ok'>>;
    return diagnostics.code;
  })
  .end();
g.node((x: string) => x.length, {
  in: (x) => {
    type Input = OK<Eq<typeof x, string>>;
    return { success: true };
  },
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: false, diagnostics: 'err' };
  },
})
  .invalidOut()
  .map((value) => {
    type Diagnostics = OK<Eq<typeof value.diagnostics, string>>;
    return value.input.length;
  })
  .end();
const undefinedDiagnostics = g.node((x: string) => x.length, {
  in: text,
  out: (x) => {
    type Output = OK<Eq<typeof x, number>>;
    return { success: false, diagnostics: undefined };
  },
});
undefinedDiagnostics
  .invalidOut()
  .map((value) => {
    type Diagnostics = OK<Eq<typeof value.diagnostics, undefined>>;
    return value.input.length;
  })
  .end();
undefinedDiagnostics.end();
// @ts-expect-error без out коннектор недоступен
inputOnlyNode.invalidOut();
// @ts-expect-error без out коннектор недоступен
inputOnlyThen.invalidOut();
// @ts-expect-error без опций коннектор недоступен
noOptions.invalidOut();
// @ts-expect-error после map коннектор недоступен
node.map((x) => x).invalidOut();
// @ts-expect-error на ребре несоответствия нет branchBy
node.invalidOut().branchBy('input');
// @ts-expect-error на ребре несоответствия нет повторного invalidOut
node.invalidOut().invalidOut();
