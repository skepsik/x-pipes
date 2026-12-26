import {
  pipe,
  PipeValidationError,
  type ActionOptions,
  type CheckResult,
  type Node,
  type Source,
} from 'x-pipes';
import { z } from 'zod';
import type { StandardSchemaV1 as Std } from '@standard-schema/spec';
type Eq<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type OK<T extends true> = T;
const g = pipe<'ok', number>();
const text = z.string(),
  num = z.number(),
  parsed = text.transform((s) => s.length);
const a = g.node(
  (x) => {
    type A = OK<Eq<typeof x, string>>;
    return x.length;
  },
  { in: text, out: num },
);
g.to(a);
a.invalidOut()
  .map(({ input, diagnostics }) => {
    type I = OK<Eq<typeof input, string>>;
    type D = OK<Eq<typeof diagnostics, Std.FailureResult['issues']>>;
    return input;
  })
  .to(a);
a.end();
const b = g.then((x: unknown) => 1 as const, {
  in: text,
  out: num,
  retryOut: undefined,
});
b.invalidOut()
  .map(({ input, diagnostics }) => {
    type I = OK<Eq<typeof input, string>>;
    diagnostics[0].path;
    return input;
  })
  .then((x) => x.length, { out: num })
  .end();
b.map((x) => {
  type O = OK<Eq<typeof x, number>>;
  return x;
}).end();
const c = g.then(
  async (x) => {
    type I = OK<Eq<typeof x, 'ok'>>;
    return x.length;
  },
  {
    out: (n) => {
      type N = OK<Eq<typeof n, number>>;
      return n
        ? { success: true }
        : { success: false, diagnostics: { code: 1 } };
    },
  },
);
c.invalidOut()
  .map(({ input, diagnostics }) => {
    type D = OK<Eq<typeof diagnostics, { code: number }>>;
    type I = OK<Eq<typeof input, 'ok'>>;
    return diagnostics.code;
  })
  .end();
const d = g.node((x: string) => x.length, {
  in: (x) => {
    type I = OK<Eq<typeof x, string>>;
    return { success: true };
  },
  out: (x) => {
    type V = OK<Eq<typeof x, number>>;
    return { success: false, diagnostics: 'err' };
  },
});
d.invalidOut()
  .map((v) => {
    type D = OK<Eq<typeof v.diagnostics, string>>;
    return v.input;
  })
  .to(d);
const f = g.node((x) => x.length, { in: text, out: undefined });
const h = g.then((x) => x.length, { in: text });
g.node(() => '42', { out: parsed })
  .map((x) => {
    type T = OK<Eq<typeof x, string>>;
    return x.length;
  })
  .end();
g.node<string, number>((s) => s.length);
g.then<number>((s) => s.length);
g.node((x: unknown) => 1, { in: text, out: num })
  .invalidOut()
  .map((v) => {
    type I = OK<Eq<typeof v.input, string>>;
    return 0;
  })
  .end();
g.then(
  (x) => {
    type I = OK<Eq<typeof x, string>>;
    return x.length;
  },
  { in: text, out: num },
);
g.then((x) => x.length, {
  in: (x) => {
    type S = OK<Eq<typeof x, 'ok'>>;
    return { success: true };
  },
});
g.node(
  (x) => {
    type I = OK<Eq<typeof x, unknown>>;
    return 42;
  },
  { out: num },
);
const result = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('a'), n: num }),
  z.object({ kind: z.literal('b') }),
]);
const br = a
  .invalidOut()
  .map((v) => v.input)
  .then((x) => ({ kind: 'a' as const, n: x.length }), {
    in: text,
    out: result,
  });
br.branchBy('kind')
  .case('a')
  .map((x) => x.n)
  .end()
  .case('b')
  .fail()
  .exhaustive();
const withIn = g.node((x) => x.length, {
  in: text,
  out: (x) => {
    type N = OK<Eq<typeof x, number>>;
    return { success: false, diagnostics: undefined };
  },
});
withIn
  .invalidOut()
  .map((v) => {
    type D = OK<Eq<typeof v.diagnostics, undefined>>;
    return v.input;
  })
  .to(withIn);
g.then((x) => x.length, {
  in: text,
  out: (y) => {
    type N = OK<Eq<typeof y, number>>;
    return { success: true };
  },
});
const v = g.node(() => {}, { out: z.void() });
const same = g.node(() => 42 as const, { out: () => ({ success: true }) });
same
  .map((v) => {
    type V = OK<Eq<typeof v, 42>>;
    return v;
  })
  .end();
const actions = [(s: string) => s.length];
const callbacks = actions.map((fn) => g.node(fn));
const opts = { in: text, out: num } satisfies ActionOptions<string, number>;
g.then((x) => x.length, opts);
g.node((x: string) => x.length, undefined);
g.then((x) => x.length, undefined);
const noOptions = g.node((x: string) => x.length);
const std: Std<string, number> = parsed;
g.then((x) => x, { out: std })
  .invalidOut()
  .map((v) => v.input)
  .to(a);
const check = (x: number): CheckResult<string> => ({
  success: false,
  diagnostics: 'empty',
});
g.then((x) => x.length, { out: check })
  .invalidOut()
  .map((v) => v.diagnostics.length)
  .end();
const retried = g.then((x) => x.length, { out: check, retryOut: 1 });
retried
  .invalidOut()
  .map(({ input, diagnostics }) => {
    type Input = OK<Eq<typeof input, 'ok'>>;
    type Diagnostics = OK<Eq<typeof diagnostics, string>>;
    return diagnostics.length;
  })
  .end();
retried
  .map((value) => {
    type Output = OK<Eq<typeof value, number>>;
    return value;
  })
  .end();
const badSource = pipe<number, number>();
const callSchema = Object.assign(() => ({ success: true as const }), {
  '~standard': num['~standard'],
});
g.node(() => 1, { out: callSchema })
  .invalidOut()
  .map((v) => v.diagnostics[0].path);
const typeless = g.node((x) => x, { in: z.unknown(), out: z.unknown() });
// @ts-expect-error
g.node(() => '42', { out: num });
// @ts-expect-error
g.then(async () => '42', { out: num });
// @ts-expect-error
g.node((x) => x.toUpperCase(), { in: text, out: num });
// @ts-expect-error
g.then((x) => x.toUpperCase(), { in: text, out: num });
// @ts-expect-error
g.node((x: number) => x, { in: text });
// @ts-expect-error
g.node(() => (Math.random() ? 42 : 'x'), { out: num });
// @ts-expect-error
g.node(() => {}, { out: num });
// @ts-expect-error
g.node(() => 42, { out: z.void() });
// @ts-expect-error
g.node(() => Promise.resolve(42), { out: z.void() });
// @ts-expect-error
g.node(() => '42', { out: callSchema });
// @ts-expect-error
badSource.then((x) => x.length, { in: text, out: num });
// @ts-expect-error
badSource.to(a);
// @ts-expect-error
g.node(() => 1, {});
// @ts-expect-error
g.node(() => 1, { retryOut: 0 });
// @ts-expect-error
g.node((x: string) => 1, { in: text, retryOut: 0 });
// @ts-expect-error
g.node(() => 1, { out: num, retryOut: '1' });
// @ts-expect-error
g.node(() => 1, { out: (s: string) => ({ success: true }) });
// @ts-expect-error
g.node(() => 1, { out: async () => ({ success: true }) });
// @ts-expect-error
f.invalidOut();
// @ts-expect-error
h.invalidOut();
// @ts-expect-error
noOptions.invalidOut();
// @ts-expect-error
a.map((x) => x).invalidOut();
// @ts-expect-error
a.invalidOut().branchBy('input');
// @ts-expect-error
a.invalidOut().invalidOut();
// @ts-expect-error
g.node(actions[0], 0);
// @ts-expect-error
g.node(actions[0], 0, actions);
// @ts-expect-error
g.then((x) => x.length, { out: undefined });
const optionsFn = { out: check, retryOut: 0 } satisfies ActionOptions<
  string,
  number
>;
g.node((x: string) => x.length, optionsFn)
  .invalidOut()
  .map((v) => {
    type D = OK<Eq<typeof v.diagnostics, string>>;
    return v.input;
  })
  .to(a);
const inputOnly = g.node((x: unknown) => 1, { in: text });
g.node((x: string) => x.length, { in: (x) => ({ success: true }) });
g.node(() => 1, { in: undefined, out: num, retryOut: 0 });
g.then((x) => x.length, { in: undefined, out: num });
g.then((x) => x.length, { in: text, out: undefined, retryOut: undefined });
g.then((x: unknown) => 1, { in: text, out: check })
  .invalidOut()
  .map((v) => {
    type I = OK<Eq<typeof v.input, string>>;
    return 0;
  })
  .end();
const mixed = g.node((x: string) => x.length, {
  in: (x) => ({ success: true }),
  out: num,
});
const broad = g.node((x: unknown) => 1, { in: text, out: num });
const before: Node<string, number, number> = broad;
const after: Source<number, number> = broad;
const untyped: Std = parsed;
g.node(() => 42, { out: untyped })
  .map((v) => {
    type I = OK<Eq<typeof v, unknown>>;
    return 42;
  })
  .end();
const flag = (n: number): { success: boolean; diagnostics: string } => ({
  success: false,
  diagnostics: 'err',
});
g.node(() => 42, { out: flag })
  .invalidOut()
  .map((v) => {
    type D = OK<Eq<typeof v.diagnostics, string>>;
    return 1;
  })
  .end();
const overload = g.node((x: unknown) => 42, { in: text, out: callSchema });
// @ts-expect-error
badSource.to(broad);
// @ts-expect-error
badSource.to(inputOnly);
// @ts-expect-error
g.node((x: 'ok') => 1, { in: text, out: num });
// @ts-expect-error
g.then((x: 'ok') => 1, { in: text, out: num });
// @ts-expect-error
badSource.then((x: unknown) => 1, { in: text, out: num });
// @ts-expect-error
g.node((x: string) => 'bad', { in: (x) => ({ success: true }), out: num });
g.node((x: string) => x.length, {
  // @ts-expect-error
  in: (x: number) => ({ success: true }),
  out: num,
});
declare const promised: Std<Promise<number>>;
// @ts-expect-error
g.node(() => 1, { out: promised });
// @ts-expect-error
g.then((x) => x.length, { in: text, retryOut: 1 });
// @ts-expect-error
g.node(() => 1, { in: undefined, out: undefined, retryOut: undefined });
// @ts-expect-error
g.then((x) => x.length, { in: (n: number) => ({ success: true }) });
// @ts-expect-error
g.then((x) => x.length, { out: (s: string) => ({ success: true }) });
// @ts-expect-error
g.node(() => 1, { out: () => false });
// @ts-expect-error
g.then(() => 1, { out: () => ({ success: false }) });
g.node(() => 1, { out: num, retryOut: 0 })
  .invalidOut()
  .then((x) => x.input)
  // @ts-expect-error
  .end();
g.node(() => 1, { out: num })
  .invalidOut()
  .map((x) => x.input)
  // @ts-expect-error
  .branchBy('kind');
const zp = z.promise(num);
type ZP = OK<Eq<Std.InferInput<typeof zp>, number | Promise<number>>>;
g.node(() => 1, { out: zp });
const nodeOpts = g.node((x: string) => x.length, {
  in: (x) => ({ success: true }),
  out: num,
});
const withInputs = g.then((x) => x.length, {
  in: (x) => ({ success: true }),
  out: num,
});
// @ts-expect-error map supplies a numeric second argument
actions.map(g.node);
g.node(
  // @ts-expect-error incompatible action
  () => '42',
  { out: num },
);
g.then(
  // @ts-expect-error incompatible action
  (x) => x.toUpperCase(),
  { in: text, out: num },
);
