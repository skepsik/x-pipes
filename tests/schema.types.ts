/* eslint-disable
  @typescript-eslint/no-unsafe-call,
  @typescript-eslint/no-unused-expressions -- зонды с намеренно неверными выражениями */
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ActionOptions, CheckResult, Node, Source } from 'x-pipes';

import { pipe } from 'x-pipes';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

declare const text: StandardSchemaV1<string>;
declare const numeric: StandardSchemaV1<number>;

{
  const graph = pipe<'ok', number>();
  const checked = graph.node((_value: unknown) => 1, {
    in: text,
    out: numeric,
  });
  const _asNode: Node<string, number, number> = checked;
  const invalid = checked.invalidOut();
  type _Invalid = Expect<
    Equal<
      typeof invalid,
      Source<
        {
          diagnostics: StandardSchemaV1.FailureResult['issues'];
          input: string;
        },
        number
      >
    >
  >;
  invalid.map((value) => {
    type _Input = Expect<Equal<typeof value.input, string>>;
    type _Path = Expect<
      Equal<
        (typeof value.diagnostics)[number]['path'],
        readonly (PropertyKey | StandardSchemaV1.PathSegment)[] | undefined
      >
    >;
    value.diagnostics[0]?.path;
    return 0;
  });
  checked.map((value) => {
    type _Output = Expect<Equal<typeof value, number>>;
    return value;
  });
  // @ts-expect-error — после map коннектор недоступен
  checked.map((value) => value).invalidOut();
  // @ts-expect-error — на ребре несоответствия нет branchBy
  checked.invalidOut().branchBy('input');
  // @ts-expect-error — на ребре несоответствия нет invalidOut
  checked.invalidOut().invalidOut();

  const inputOnly = graph.node((value: string) => value.length, { in: text });
  // @ts-expect-error — без out коннектор недоступен
  inputOnly.invalidOut();
  const plain = graph.node((value: string) => value.length);
  // @ts-expect-error — без опций коннектор недоступен
  plain.invalidOut();
}

{
  const graph = pipe<'ok', number>();
  const chained = graph.then((_value: unknown) => 1 as const, {
    in: text,
    out: numeric,
  });
  chained.invalidOut().map((value) => {
    type _Input = Expect<Equal<typeof value.input, string>>;
    return value.input;
  });
  chained.map((value) => {
    type _Output = Expect<Equal<typeof value, number>>;
    return value;
  });
  // @ts-expect-error — без out коннектор недоступен
  graph.then((value) => value.length, { in: text }).invalidOut();
  // @ts-expect-error — без опций коннектор недоступен
  graph.then((value) => value.length).invalidOut();
}

{
  const graph = pipe<'ok', number>();
  const user = graph.node((value: string) => value.length, {
    out: (value) =>
      value ? { success: true } : { diagnostics: { code: 1 }, success: false },
  });
  user.invalidOut().map((value) => {
    type _Input = Expect<Equal<typeof value.input, string>>;
    type _Diagnostics = Expect<
      Equal<typeof value.diagnostics, { code: number }>
    >;
    return value.diagnostics.code;
  });

  const empty = graph.then((value) => value.length, {
    out: (_value): CheckResult<undefined> => ({
      diagnostics: undefined,
      success: false,
    }),
  });
  empty.invalidOut().map((_value) => {
    type _Diagnostics = Expect<Equal<typeof _value.diagnostics, undefined>>;
    return 0;
  });

  const flag = (_value: number): { diagnostics: string; success: boolean } => ({
    diagnostics: 'err',
    success: _value > 0,
  });
  graph
    .node(() => 42, { out: flag })
    .invalidOut()
    .map((_value) => {
      type _Diagnostics = Expect<Equal<typeof _value.diagnostics, string>>;
      return 1;
    });
}

{
  const graph = pipe<string, string>();
  const branched = graph.node(
    (value: string) => ({ kind: 'ready' as const, value }),
    {
      out: (result) =>
        result.kind === 'ready'
          ? { success: true }
          : { diagnostics: 'kind', success: false },
    },
  );
  branched
    .invalidOut()
    .map((value) => value.input)
    .end();
  branched
    .map((value) => {
      type _Output = Expect<
        Equal<typeof value, { kind: 'ready'; value: string }>
      >;
      return value;
    })
    .branchBy('kind')
    .case('ready')
    .map((value) => value.value)
    .end()
    .exhaustive();
}

{
  const graph = pipe<'ok', number>();
  const retried = graph.then((value) => value.length, {
    out: numeric,
    retryOut: 1,
  });
  retried.invalidOut().map((value) => {
    type _Input = Expect<Equal<typeof value.input, 'ok'>>;
    return value.input.length;
  });
  retried.map((value) => {
    type _Output = Expect<Equal<typeof value, number>>;
    return value;
  });
  graph.node((value: string) => value.length, {
    in: text,
    out: numeric,
    retryOut: undefined,
  });
  graph.then((value) => value.length, {
    in: text,
    out: undefined,
    retryOut: undefined,
  });
  const options = {
    out: numeric,
    retryOut: 0,
  } satisfies ActionOptions<string, number>;
  graph.node((value: string) => value.length, options);
  // @ts-expect-error — retryOut требует out
  graph.node(() => 1, { retryOut: 0 });
  // @ts-expect-error — in недостаточно для повторов
  graph.node((_value: string) => 1, { in: text, retryOut: 0 });
  // @ts-expect-error — лимит должен быть числом
  graph.node(() => 1, { out: numeric, retryOut: '1' });
  // @ts-expect-error — retryOut требует out
  graph.then((value) => value.length, { in: text, retryOut: 1 });
}
