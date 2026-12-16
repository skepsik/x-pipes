// Изолированные пробы вывода типов из design/schema.md до реализации фасада.
export {}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
type Expect<T extends true> = T

// Структурная модель используемой части Standard Schema V1.
interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) =>
      | { value: Output; issues?: undefined }
      | StandardSchemaV1.FailureResult
    readonly types?: { readonly input: Input; readonly output: Output }
  }
}

declare namespace StandardSchemaV1 {
  type InferInput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['input']
  type FailureResult = { readonly issues: readonly { readonly message: string }[] }
}

type CheckResult<D> =
  | { readonly success: true }
  | { readonly success: false; readonly diagnostics: D }

type CheckFn<Value, D> = (value: Value) => CheckResult<D>
type UserCheck<Value, D> = CheckFn<Value, D> & { readonly '~standard'?: never }
type InCheck<In> = StandardSchemaV1 | UserCheck<In, unknown>
type OutCheck<R> = StandardSchemaV1 | UserCheck<Awaited<R>, unknown>

type ActionOptions<In, R> =
  | {
      readonly in: InCheck<In>
      readonly out?: never
      readonly retryOut?: never
    }
  | {
      readonly in?: InCheck<In>
      readonly out: OutCheck<R>
      readonly retryOut?: number
    }

type ActionInput<DefaultIn, Options> =
  Options extends { readonly in: infer S extends StandardSchemaV1 }
    ? StandardSchemaV1.InferInput<S>
    : DefaultIn

type ActionOutput<R, Options> =
  Options extends { readonly out: infer S extends StandardSchemaV1 }
    ? StandardSchemaV1.InferInput<S>
    : Awaited<R>

type FailureDiagnostics<Result> =
  Result extends { success: true } ? never
    : Result extends { diagnostics: infer D } ? D : never

type OutDiagnostics<C> =
  C extends StandardSchemaV1 ? StandardSchemaV1.FailureResult['issues']
  : C extends (value: never) => infer Result ? FailureDiagnostics<Result>
    : never

declare const text: StandardSchemaV1<string>
declare const numeric: StandardSchemaV1<number>
declare const voidSchema: StandardSchemaV1<void>
declare const promised: StandardSchemaV1<Promise<number>>
declare const parsed: StandardSchemaV1<string, number>
declare const broad: StandardSchemaV1<unknown, number>
declare const callable: StandardSchemaV1<number> & CheckFn<string, string>
declare const untyped: { '~standard': Omit<StandardSchemaV1['~standard'], 'types'> }
declare const incomplete: CheckFn<string, string> & {
  readonly '~standard': Omit<StandardSchemaV1<number>['~standard'], 'vendor'>
}

{
  type Options = ActionOptions<string, Promise<number>>
  const inputOnly: Options = { in: text }
  const outputOnly: Options = { out: numeric }
  const both = { in: text, out: numeric, retryOut: 2 } satisfies Options
  type Input = Expect<Equal<ActionInput<unknown, typeof both>, string>>
  type Output = Expect<Equal<ActionOutput<Promise<42>, typeof both>, number>>
  type Issues = Expect<Equal<OutDiagnostics<typeof both.out>, StandardSchemaV1.FailureResult['issues']>>

  // @ts-expect-error — нужна хотя бы одна проверка
  const empty: Options = {}
  // @ts-expect-error — повторы требуют out
  const retryOnly: Options = { retryOut: 1 }
  // @ts-expect-error — in недостаточно для повторов
  const retryInput: Options = { in: text, retryOut: 2 }
  // @ts-expect-error — число повторов задано строкой
  const badLimit: Options = { out: numeric, retryOut: '2' }
  // @ts-expect-error — в зарезервированном поле отсутствует vendor
  const invalidSchema: ActionOptions<string, string> = { out: incomplete }
}

// Проверка контекстного типа параметра и совместимости входящих рёбер.
declare function nodeInput<S extends StandardSchemaV1, R>(
  action: (input: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
  options: { in: S },
): (input: StandardSchemaV1.InferInput<S>) => Awaited<R>

declare function thenInput<Src, S extends StandardSchemaV1, R>(
  source: Src,
  action: (input: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
  options: { in: S } & ([Src] extends [StandardSchemaV1.InferInput<S>] ? unknown : never),
): Awaited<R>;

{
  const length = nodeInput(value => value.length, { in: text })
  type Length = Expect<Equal<ReturnType<typeof length>, number>>
  nodeInput((value: unknown) => value, { in: text })
  // @ts-expect-error — действие должно принимать строку
  nodeInput((value: number) => value, { in: text })
  // @ts-expect-error — несовместимый вход узла
  length(42)
  thenInput('ok' as const, value => {
    type Input = Expect<Equal<typeof value, string>>
    return value.length
  }, { in: text })
  // @ts-expect-error — источник несовместим с in
  thenInput(42, value => value.length, { in: text })
}

// Совместимость определяет только Awaited<R>. При ошибке исключаем любой
// завершающийся возврат, включая void и непосредственный возврат промиса.
type CompatibleAction<R, Options> =
  Options extends { out: infer S extends StandardSchemaV1 }
    ? [Awaited<R>] extends [StandardSchemaV1.InferInput<S>]
      ? unknown
      : (value: never) => never
    : unknown

declare function nodeOutput<P, R, Options extends ActionOptions<P, R>>(
  action: ((input: P) => R) & CompatibleAction<R, NoInfer<Options>>,
  options: Options,
): ActionOutput<R, Options>

declare function thenOutput<R, Options extends ActionOptions<string, R>>(
  action: ((input: string) => R) & CompatibleAction<R, NoInfer<Options>>,
  options: Options,
): ActionOutput<R, Options>;

{
  const literal = nodeOutput(() => 42 as const, { out: numeric })
  const asyncResult = nodeOutput(async (s: string) => s.length, { out: numeric, retryOut: 2 })
  const original = nodeOutput(() => '42', { out: parsed })
  const wide = nodeOutput(() => 42, { out: broad })
  const missingTypes = nodeOutput(() => 42, { out: untyped })
  const chained = thenOutput(value => value.length, { out: numeric })
  type Literal = Expect<Equal<typeof literal, number>>
  type Async = Expect<Equal<typeof asyncResult, number>>
  type Original = Expect<Equal<typeof original, string>>
  type Wide = Expect<Equal<typeof wide, unknown>>
  type Missing = Expect<Equal<typeof missingTypes, unknown>>
  type Chained = Expect<Equal<typeof chained, number>>

  nodeOutput(
    // @ts-expect-error — ошибка должна указывать на действие
    () => '42',
    { out: numeric },
  )
  // @ts-expect-error — после ожидания получена строка
  thenOutput(async () => '42', { out: numeric })
  // @ts-expect-error — у вызываемой схемы приоритет имеет Standard Schema
  nodeOutput(() => '42', { out: callable })
  // @ts-expect-error — весь тип возврата должен подходить схеме
  nodeOutput(() => Math.random() > 0.5 ? 42 : '42', { out: numeric })
  // @ts-expect-error — void несовместим с number
  nodeOutput(() => {}, { out: numeric })
  const empty = nodeOutput(() => {}, { out: voidSchema })
  type Empty = Expect<Equal<typeof empty, void>>
  // @ts-expect-error — number несовместим с void
  nodeOutput(() => 42, { out: voidSchema })
  // @ts-expect-error — после ожидания получен number
  thenOutput(async () => 42, { out: voidSchema })
  // @ts-expect-error — после ожидания number несовместим с Promise<number>
  nodeOutput(() => Promise.resolve(42), { out: promised })
}

{
  const checks = {
    in: value => value ? { success: true } : { success: false, diagnostics: Symbol() },
    out: value => value > 5
      ? { success: true }
      : { success: false, diagnostics: { code: 'small' } },
  } satisfies ActionOptions<string, Promise<number>>
  type Input = Expect<Equal<ActionInput<string, typeof checks>, string>>
  type Output = Expect<Equal<ActionOutput<Promise<42>, typeof checks>, 42>>
  type Details = Expect<Equal<OutDiagnostics<typeof checks.out>, { code: string }>>
  type ExplicitUndefined = Expect<Equal<OutDiagnostics<CheckFn<number, undefined>>, undefined>>
}

// Совместный вывод при заданной входной схеме и проверке out.
declare function checkedNode<S extends StandardSchemaV1, R, C>(
  action: ((input: NoInfer<StandardSchemaV1.InferInput<S>>) => R)
    & CompatibleAction<R, { out: NoInfer<C> }>,
  options: { in: S; out: C & OutCheck<R>; retryOut?: number },
): {
  in: (value: StandardSchemaV1.InferInput<S>) => void
  map: <T>(fn: (value: ActionOutput<R, { out: C }>) => T) => T
  invalidOut: () => { input: StandardSchemaV1.InferInput<S>; diagnostics: OutDiagnostics<C> }
};

{
  const result = checkedNode(async value => {
    type Input = Expect<Equal<typeof value, string>>
    return value.length
  }, { in: text, out: numeric, retryOut: 2 })
  result.map(value => {
    type Output = Expect<Equal<typeof value, number>>
  })
  const invalid = result.invalidOut()
  type Issues = Expect<Equal<typeof invalid.diagnostics, StandardSchemaV1.FailureResult['issues']>>
  const checked = checkedNode(value => value.length, {
    in: text,
    out: n => {
      type Value = Expect<Equal<typeof n, number>>
      return n > 0 ? { success: true } : { success: false, diagnostics: { code: 'empty' } }
    },
  })
  const failure = checked.invalidOut()
  type Diagnostics = Expect<Equal<typeof failure.diagnostics, { code: string }>>
  const wide = checkedNode((s: unknown) => String(s), { in: text, out: text })
  const rejected = wide.invalidOut()
  type OriginalInput = Expect<Equal<typeof rejected.input, string>>
  // @ts-expect-error — даже при широком параметре действия вход узла задаёт схема
  wide.in(42)
  checkedNode(
    // @ts-expect-error — действие возвращает строку при числовой схеме
    s => s.toUpperCase(),
    { in: text, out: numeric },
  )
}

declare function overloaded(value: number): CheckResult<string>
declare function overloaded(value: string): CheckResult<number>;

{
  // У самой перегруженной функции infer видит последнюю сигнатуру.
  type Last = Expect<Equal<OutDiagnostics<typeof overloaded>, number>>
  const wrapped = checkedNode(value => value.length, { in: text, out: n => overloaded(n) })
  const invalid = wrapped.invalidOut()
  type Selected = Expect<Equal<typeof invalid.diagnostics, string>>
}

{
  function check(value: number): { success: boolean; diagnostics: string } {
    return { success: value > 0, diagnostics: 'Expected positive number' }
  }
  const accepted: UserCheck<number, unknown> = check
  type Diagnostic = Expect<Equal<OutDiagnostics<typeof check>, string>>
  const step = checkedNode(value => value.length, { in: text, out: check })
  type OnFailure = Expect<Equal<ReturnType<typeof step.invalidOut>['diagnostics'], string>>
}
