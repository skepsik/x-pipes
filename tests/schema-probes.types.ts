/* eslint-disable
  @typescript-eslint/no-floating-promises,
  @typescript-eslint/no-namespace,
  @typescript-eslint/require-await -- зонды с намеренно неверными выражениями */
// Изолированные пробы вывода типов из design/schema.md до реализации фасада.
export {};

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

// Структурная модель используемой части Standard Schema V1.
interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly types?: { readonly input: Input; readonly output: Output };
    readonly validate: (
      value: unknown,
    ) => StandardSchemaV1.FailureResult | { issues?: undefined; value: Output };
    readonly vendor: string;
    readonly version: 1;
  };
}

declare namespace StandardSchemaV1 {
  type FailureResult = {
    readonly issues: readonly { readonly message: string }[];
  };
  type InferInput<S extends StandardSchemaV1> = NonNullable<
    S['~standard']['types']
  >['input'];
}

type ActionInput<DefaultIn, Options> = Options extends {
  readonly in: infer S extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferInput<S>
  : DefaultIn;

type ActionOptions<In, R> =
  | {
      readonly in: InCheck<In>;
      readonly out?: never;
      readonly retryOut?: never;
    }
  | {
      readonly in?: InCheck<In>;
      readonly out: OutCheck<R>;
      readonly retryOut?: number;
    };
type ActionOutput<R, Options> = Options extends {
  readonly out: infer S extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferInput<S>
  : Awaited<R>;
type CheckFn<Value, D> = (value: Value) => CheckResult<D>;
type CheckResult<D> =
  | { readonly diagnostics: D; readonly success: false }
  | { readonly success: true };

type FailureDiagnostics<Result> = Result extends { success: true }
  ? never
  : Result extends { diagnostics: infer D }
    ? D
    : never;

type InCheck<In> = StandardSchemaV1 | UserCheck<In, unknown>;

type OutCheck<R> = StandardSchemaV1 | UserCheck<Awaited<R>, unknown>;

type OutDiagnostics<C> = C extends StandardSchemaV1
  ? StandardSchemaV1.FailureResult['issues']
  : C extends (value: never) => infer Result
    ? FailureDiagnostics<Result>
    : never;

type UserCheck<Value, D> = CheckFn<Value, D> & { readonly '~standard'?: never };

declare const text: StandardSchemaV1<string>;
declare const numeric: StandardSchemaV1<number>;
declare const voidSchema: StandardSchemaV1<void>;
declare const promised: StandardSchemaV1<Promise<number>>;
declare const parsed: StandardSchemaV1<string, number>;
declare const broad: StandardSchemaV1<unknown, number>;
declare const callable: CheckFn<string, string> & StandardSchemaV1<number>;
declare const untyped: {
  '~standard': Omit<StandardSchemaV1['~standard'], 'types'>;
};
declare const incomplete: CheckFn<string, string> & {
  readonly '~standard': Omit<StandardSchemaV1<number>['~standard'], 'vendor'>;
};

{
  type Options = ActionOptions<string, Promise<number>>;
  const _inputOnly: Options = { in: text };
  const _outputOnly: Options = { out: numeric };
  const _both = { in: text, out: numeric, retryOut: 2 } satisfies Options;
  type _Input = Expect<Equal<ActionInput<unknown, typeof _both>, string>>;
  type _Output = Expect<Equal<ActionOutput<Promise<42>, typeof _both>, number>>;
  type _Issues = Expect<
    Equal<
      OutDiagnostics<typeof _both.out>,
      StandardSchemaV1.FailureResult['issues']
    >
  >;

  // @ts-expect-error — нужна хотя бы одна проверка
  const _empty: Options = {};
  // @ts-expect-error — повторы требуют out
  const _retryOnly: Options = { retryOut: 1 };
  // @ts-expect-error — in недостаточно для повторов
  const _retryInput: Options = { in: text, retryOut: 2 };
  // @ts-expect-error — число повторов задано строкой
  const _badLimit: Options = { out: numeric, retryOut: '2' };
  // @ts-expect-error — в зарезервированном поле отсутствует vendor
  const _invalidSchema: ActionOptions<string, string> = { out: incomplete };
}

// Проверка контекстного типа параметра и совместимости входящих рёбер.
declare function nodeInput<S extends StandardSchemaV1, R>(
  action: (input: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
  options: { in: S },
): (input: StandardSchemaV1.InferInput<S>) => Awaited<R>;

declare function thenInput<Src, S extends StandardSchemaV1, R>(
  source: Src,
  action: (input: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
  options: ([Src] extends [StandardSchemaV1.InferInput<S>]
    ? unknown
    : never) & { in: S },
): Awaited<R>;

{
  const length = nodeInput((value) => value.length, { in: text });
  type _Length = Expect<Equal<ReturnType<typeof length>, number>>;
  nodeInput((value: unknown) => value, { in: text });
  // @ts-expect-error — действие должно принимать строку
  nodeInput((value: number) => value, { in: text });
  // @ts-expect-error — несовместимый вход узла
  length(42);
  thenInput(
    'ok' as const,
    (value) => {
      type _Input = Expect<Equal<typeof value, string>>;
      return value.length;
    },
    { in: text },
  );
  // @ts-expect-error — источник несовместим с in
  thenInput(42, (value) => value.length, { in: text });
}

// Совместимость определяет только Awaited<R>. При ошибке исключаем любой
// завершающийся возврат, включая void и непосредственный возврат промиса.
type CompatibleAction<R, Options> = Options extends {
  out: infer S extends StandardSchemaV1;
}
  ? [Awaited<R>] extends [StandardSchemaV1.InferInput<S>]
    ? unknown
    : (value: never) => never
  : unknown;

declare function nodeOutput<P, R, Options extends ActionOptions<P, R>>(
  action: ((input: P) => R) & CompatibleAction<R, NoInfer<Options>>,
  options: Options,
): ActionOutput<R, Options>;

declare function thenOutput<R, Options extends ActionOptions<string, R>>(
  action: ((input: string) => R) & CompatibleAction<R, NoInfer<Options>>,
  options: Options,
): ActionOutput<R, Options>;

{
  const _literal = nodeOutput(() => 42 as const, { out: numeric });
  const _asyncResult = nodeOutput(async (s: string) => s.length, {
    out: numeric,
    retryOut: 2,
  });
  const _original = nodeOutput(() => '42', { out: parsed });
  const _wide = nodeOutput(() => 42, { out: broad });
  const _missingTypes = nodeOutput(() => 42, { out: untyped });
  const _chained = thenOutput((value) => value.length, { out: numeric });
  type _Literal = Expect<Equal<typeof _literal, number>>;
  type _Async = Expect<Equal<typeof _asyncResult, number>>;
  type _Original = Expect<Equal<typeof _original, string>>;
  type _Wide = Expect<Equal<typeof _wide, unknown>>;
  type _Missing = Expect<Equal<typeof _missingTypes, unknown>>;
  type _Chained = Expect<Equal<typeof _chained, number>>;

  nodeOutput(
    // @ts-expect-error — ошибка должна указывать на действие
    () => '42',
    { out: numeric },
  );
  // @ts-expect-error — после ожидания получена строка
  thenOutput(async () => '42', { out: numeric });
  // @ts-expect-error — у вызываемой схемы приоритет имеет Standard Schema
  nodeOutput(() => '42', { out: callable });
  // @ts-expect-error — весь тип возврата должен подходить схеме
  nodeOutput(() => (Math.random() > 0.5 ? 42 : '42'), { out: numeric });
  // @ts-expect-error — void несовместим с number
  nodeOutput(() => {}, { out: numeric });
  const _empty = nodeOutput(() => {}, { out: voidSchema });
  type _Empty = Expect<Equal<typeof _empty, void>>;
  // @ts-expect-error — number несовместим с void
  nodeOutput(() => 42, { out: voidSchema });
  // @ts-expect-error — после ожидания получен number
  thenOutput(async () => 42, { out: voidSchema });
  // @ts-expect-error — после ожидания number несовместим с Promise<number>
  nodeOutput(() => Promise.resolve(42), { out: promised });
}

{
  const _checks = {
    in: (value) =>
      value ? { success: true } : { diagnostics: Symbol(), success: false },
    out: (value) =>
      value > 5
        ? { success: true }
        : { diagnostics: { code: 'small' }, success: false },
  } satisfies ActionOptions<string, Promise<number>>;
  type _Input = Expect<Equal<ActionInput<string, typeof _checks>, string>>;
  type _Output = Expect<Equal<ActionOutput<Promise<42>, typeof _checks>, 42>>;
  type _Details = Expect<
    Equal<OutDiagnostics<typeof _checks.out>, { code: string }>
  >;
  type _ExplicitUndefined = Expect<
    Equal<OutDiagnostics<CheckFn<number, undefined>>, undefined>
  >;
}

// Совместный вывод при заданной входной схеме и проверке out.
declare function checkedNode<S extends StandardSchemaV1, R, C>(
  action: ((input: NoInfer<StandardSchemaV1.InferInput<S>>) => R) &
    CompatibleAction<R, { out: NoInfer<C> }>,
  options: { in: S; out: C & OutCheck<R>; retryOut?: number },
): {
  in: (value: StandardSchemaV1.InferInput<S>) => void;
  invalidOut: () => {
    diagnostics: OutDiagnostics<C>;
    input: StandardSchemaV1.InferInput<S>;
  };
  map: <T>(fn: (value: ActionOutput<R, { out: C }>) => T) => T;
};

{
  const result = checkedNode(
    async (value) => {
      type _Input = Expect<Equal<typeof value, string>>;
      return value.length;
    },
    { in: text, out: numeric, retryOut: 2 },
  );
  result.map((_value) => {
    type _Output = Expect<Equal<typeof _value, number>>;
  });
  const _invalid = result.invalidOut();
  type _Issues = Expect<
    Equal<typeof _invalid.diagnostics, StandardSchemaV1.FailureResult['issues']>
  >;
  const checked = checkedNode((value) => value.length, {
    in: text,
    out: (n) => {
      type _Value = Expect<Equal<typeof n, number>>;
      return n > 0
        ? { success: true }
        : { diagnostics: { code: 'empty' }, success: false };
    },
  });
  const _failure = checked.invalidOut();
  type _Diagnostics = Expect<
    Equal<typeof _failure.diagnostics, { code: string }>
  >;
  const wide = checkedNode((s: unknown) => String(s), { in: text, out: text });
  const _rejected = wide.invalidOut();
  type _OriginalInput = Expect<Equal<typeof _rejected.input, string>>;
  // @ts-expect-error — даже при широком параметре действия вход узла задаёт схема
  wide.in(42);
  checkedNode(
    // @ts-expect-error — действие возвращает строку при числовой схеме
    (s) => s.toUpperCase(),
    { in: text, out: numeric },
  );
}

declare function overloaded(value: number): CheckResult<string>;
declare function overloaded(value: string): CheckResult<number>;

{
  // У самой перегруженной функции infer видит последнюю сигнатуру.
  type _Last = Expect<Equal<OutDiagnostics<typeof overloaded>, number>>;
  const wrapped = checkedNode((value) => value.length, {
    in: text,
    out: (n) => overloaded(n),
  });
  const _invalid = wrapped.invalidOut();
  type _Selected = Expect<Equal<typeof _invalid.diagnostics, string>>;
}

{
  function check(value: number): { diagnostics: string; success: boolean } {
    return { diagnostics: 'Expected positive number', success: value > 0 };
  }
  const _accepted: UserCheck<number, unknown> = check;
  type _Diagnostic = Expect<Equal<OutDiagnostics<typeof check>, string>>;
  const _step = checkedNode((value) => value.length, { in: text, out: check });
  type _OnFailure = Expect<
    Equal<ReturnType<typeof _step.invalidOut>['diagnostics'], string>
  >;
}
