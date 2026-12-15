// Проектные декларации branchBy. Прямые стыки проверяются на типах пакета.
import type { Source, Node as PackageNode, Pipe } from 'x-pipes'

type Single<T, All = T> = T extends unknown ? [All] extends [T] ? T : never : never

// keyof оставляет только ключи, общие для всех вариантов после удаления индексов.
type KnownKeys<T> = keyof {
  [K in keyof T as {} extends Record<K, unknown> ? never : K]: T[K]
}

// Проверяем каждый вариант отдельно, а отвергаем весь тип дискриминатора.
type IsLiteral<T> = T extends string
  ? {} extends Record<T, unknown> ? false : true
  : false

type Leaf<T, P extends string> =
  [T] extends [object]
    ? P extends `${infer K}.${infer Rest}`
      ? K extends '' ? never : K extends KnownKeys<T> & keyof T ? Leaf<T[K], Rest> : never
      : P extends '' ? never : P extends KnownKeys<T> & keyof T
        ? false extends IsLiteral<T[P]> ? never : T[P]
        : never
    : never

type NarrowAt<T, P extends string, V> = T extends unknown
  ? P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
      ? [NarrowAt<T[K], Rest, V>] extends [never] ? never
        : T & { [F in K]: NarrowAt<T[F], Rest, V> }
      : never
    : P extends keyof T
      ? V extends T[P] ? T & { [F in P]: V } : never
      : never
  : never

type Arm<T, Out, Next> = {
  map: <R>(fn: (value: T) => R) => Arm<R, Out, Next>
  to: <S, O>(target: Node<T, S, O>) => Next
  fail: () => Next
  end: [T] extends [Out] ? () => Next : Source<T, Out>['end']
}

type Guard<T> = (value: T) => boolean
type Guarded<T, Out, Next> = Arm<T, Out, Next> & {
  andWhen: (fn: Guard<T>) => Guarded<T, Out, Next>
}

type Exhaustive<Missing> = [Missing] extends [never]
  ? () => void
  : {
      readonly error: 'Non-exhaustive branching'
      readonly missing: Missing
    }

// Учитываем литерал дискриминатора, даже при более узком типе аргумента.
type SelectedLiteral<Kind, Arg> = [Arg] extends [never] ? never
  : Single<Kind extends unknown ? [Arg] extends [Kind] ? Kind : never : never>

type CaseArm<T, Out, P extends string, Used, V> =
  Arm<NarrowAt<T, P, V>, Out, NextCase<T, Out, P, Used | V>>
  & More<T, Out, P, Used | V, V>

type Cases<T, Out, P extends string, Used = never> = {
  case: <V extends Exclude<Leaf<T, P>, Used>>(
    ...args: [value: V] & ([SelectedLiteral<Leaf<T, P>, V>] extends [never] ? never : unknown)
  ) => CaseArm<T, Out, P, Used, SelectedLiteral<Leaf<T, P>, V>>
}

type NextCase<T, Out, P extends string, Used> = Cases<T, Out, P, Used> & {
  otherwise: () => Arm<T, Out, void>
  exhaustive: Exhaustive<Exclude<Leaf<T, P>, Used>>
}

type More<T, Out, P extends string, Used, V> = {
  when: (fn: Guard<NarrowAt<T, P, V>>) =>
    Guarded<NarrowAt<T, P, V>, Out,
      NextCase<T, Out, P, Used> & More<T, Out, P, Used, V>>
}

type Branch<T, Out> = {
  branchBy: <P extends string>(
    ...args: [path: P] & ([Single<P>] extends [never] ? never : [Leaf<T, P>] extends [never] ? never : unknown)
  ) => Cases<T, Out, P>
}

interface Direct<T, Out> extends Source<T, Out> {
  fail: () => void
  map: <R>(fn: (value: T) => R) => Direct<R, Out>
  then: <R>(fn: (value: T) => R) => Direct<Awaited<R>, Out> & Branch<Awaited<R>, Out>
}
interface Node<In, Src, Out> extends Direct<Src, Out>, Branch<Src, Out> {
  readonly in: PackageNode<In, Src, Out>['in']
}
interface Graph<In, Out> extends Direct<In, Out> {
  node: <P, R>(fn: (value: P) => R) => Node<P, Awaited<R>, Out>
  compile: Pipe<In, Out>['compile']
}
declare function pipe<In, Out>(): Graph<In, Out>
declare function checkIssue(issue: string): Promise<Result>
type Result =
  | { kind: 'ready'; id: string; round: number }
  | { kind: 'escalate'; message: string }

function configure(node: Node<string, Result, string>) {
  // @ts-expect-error — в результате действия нет такого поля
  node.branchBy('missing')
  node.branchBy('kind')
    .case('ready').map(result => result.id).end()
    .case('escalate').map(result => result.message).end()
    .exhaustive()
}
configure(pipe<string, string>().node(checkIssue))

const g = pipe<string, string>()
const check = g.node((issue: string): Promise<Result> => checkIssue(issue))
const retry = g.node((id: string) => id)
const report = g.node((message: string) => message)

g.to(check)
retry.to(check)
report.end()

check.branchBy('kind')
  .case('ready')
  .when(result => result.round < 2)
  .map(result => result.id)
  .to(retry)
  .when(result => result.round >= 2)
  .map(result => result.id)
  .end()
  .case('escalate')
  .map(result => result.message)
  .to(report)
  .otherwise()
  .map(() => 'No route')
  .end()

type Ready = { kind: 'ready'; id: string }
type Escalate = { kind: 'escalate'; message: string }
type Report = { runId: string; common: Ready | Escalate }

declare function inspect(input: string): Promise<Report>

const graph = pipe<string, string>()
const save = graph.node((data: { runId: string; id: string }) => data.id)
save.end()

const source = graph.then(inspect)
source.branchBy('common.kind')
  .case('ready')
  .when(result => result.common.id.length > 0)
  .andWhen(result => result.runId.length > 0)
  .map(result => ({ runId: result.runId, id: result.common.id }))
  .to(save)
  .case('escalate')
  .map(result => result.common.message)
  .end()
  .otherwise()
  .map(result => result.runId)
  .end()

// Независимые проверки типов. Каждая цепочка описывает отдельную сборку.
const savedBuilder = source.branchBy('common.kind')
const afterReadyArm = savedBuilder.case('ready').fail()
// @ts-expect-error — возвращённый сборщик уже учитывает ready
afterReadyArm.case('ready')
// Тип сохранённой ссылки прежний. Занятость точки проверяется при сборке.
savedBuilder.case('ready').fail()

// @ts-expect-error — ветвление на входе
graph.branchBy('kind')
// @ts-expect-error — после map нет branchBy
source.map(x => x).branchBy('common.kind')
// @ts-expect-error — путь отсутствует
source.branchBy('common.missing')
// @ts-expect-error — пустой сегмент
source.branchBy('common..kind')
// @ts-expect-error — широкий string
source.branchBy('runId')
// @ts-expect-error — неизвестный литерал
source.branchBy('common.kind').case('unknown')
// @ts-expect-error — повтор литерала
source.branchBy('common.kind').case('ready').map(x => x.runId).end().case('ready')
// @ts-expect-error — в ready отсутствует message
source.branchBy('common.kind').case('ready').map(x => x.common.message)
// @ts-expect-error — otherwise видит оба варианта
source.branchBy('common.kind').case('ready').map(x => x.runId).end().otherwise().map(x => x.common.id)
// @ts-expect-error — тип источника плеча не подходит save
source.branchBy('common.kind').case('ready').to(save)
// @ts-expect-error — промис маппера не раскрывается
source.branchBy('common.kind').case('ready').map(async x => x.runId).end()

type Outer = { common: Ready; ticket: number } | { common: Escalate; reason: string }
declare const outer: Branch<Outer, string>
outer.branchBy('common.kind').case('ready').map(x => x.ticket).map(String).end()
// @ts-expect-error — внешний вариант с reason исключён
outer.branchBy('common.kind').case('ready').map(x => x.reason)
declare const bad: Branch<Report | { common: { other: number } }, string>
// @ts-expect-error — путь есть только у одного варианта
bad.branchBy('common.kind')
declare const mixed: Branch<{ common: { kind: 'ok' | 1 } }, string>
// @ts-expect-error — числовой вариант листа
mixed.branchBy('common.kind')
declare const optional: Branch<{ common?: Ready }, string>
// @ts-expect-error — промежуточный сегмент допускает undefined
optional.branchBy('common.kind')
declare const deep: Branch<{ a: { b: { kind: 'ok' | 'fail' } } }, 'ok'>
deep.branchBy('a.b.kind').case('ok').map(x => x.a.b.kind).end()

declare const key: 'kind' | 'other'
declare const either: Branch<{ kind: 'yes'; other: 'no' }, string>
// @ts-expect-error — путь должен быть одним литералом
either.branchBy(key)
declare const value: 'ready' | 'escalate'
// @ts-expect-error — case принимает один литерал
source.branchBy('common.kind').case(value)
retry.then(inspect).branchBy('common.kind').case('ready').map(x => x.runId).end()

type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Expect<T extends true> = T

const complete = source.branchBy('common.kind')
  .case('ready').map(x => ({ runId: x.runId, id: x.common.id })).to(save)
  .case('escalate').map(x => x.common.message).end()
const closed = complete.exhaustive()
type Closed = Expect<Equal<typeof closed, void>>

type Extended = Report | { runId: string; common: { kind: 'pending' } }
declare const extended: Branch<Extended, string>
const incomplete = extended.branchBy('common.kind')
  .case('ready').map(x => x.common.id).end()
  .case('escalate').map(x => x.common.message).end()
type CoverageError = Expect<Equal<typeof incomplete.exhaustive.error, 'Non-exhaustive branching'>>
type Missing = Expect<Equal<typeof incomplete.exhaustive.missing, 'pending'>>
// @ts-expect-error — в расширенном типе добавился pending
incomplete.exhaustive()

const guarded = check.branchBy('kind')
  .case('ready').when(x => x.round < 2).andWhen(x => !!x.id).map(x => x.id).to(retry)
  .when(x => x.round >= 2).map(x => x.id).end()
  .case('escalate').map(x => x.message).end()
guarded.exhaustive()
// @ts-expect-error — литерал уже использован, хотя покрытие условное
guarded.case('ready')

const fallback = guarded.otherwise()
// @ts-expect-error — otherwise уже выбран
fallback.exhaustive()
// @ts-expect-error — открытое плечо требуется сначала закрыть
source.branchBy('common.kind').case('ready').exhaustive()
const eitherBuilder = Math.random() ? complete : incomplete
// @ts-expect-error — проверка должна пройти у каждого возможного сборщика
eitherBuilder.exhaustive()

pipe<string, number>().fail()
pipe<string, number>().then(checkIssue).fail()
pipe<string, number>().map(x => Promise.resolve(x)).fail()
source.branchBy('common.kind').case('ready').fail().case('escalate').map(x => x.common.message).fail().exhaustive()
const failed = source.branchBy('common.kind').case('ready').fail().otherwise().fail()
type Failed = Expect<Equal<typeof failed, void>>
// @ts-expect-error — fail принимает причину только с ребра
pipe<string, number>().fail('error')

// Контрольные случаи: конечный шаблон и явно объявленный вложенный ключ.
type FiniteKind = `issue-${1 | 2}`
declare const finite: Branch<{ kind: FiniteKind }, string>
const firstIssue = finite.branchBy('kind').case('issue-1').fail()
type RemainingIssue = Expect<Equal<typeof firstIssue.exhaustive.missing, 'issue-2'>>
firstIssue.case('issue-2').fail().exhaustive()

type CommonKind = 'ready' | 'escalate'
type MutableCommon = { kind: CommonKind }
declare const named: Branch<{ common: MutableCommon }, 'ready'>
named.branchBy('common.kind').case('ready').map(x => x.common.kind).end()

type PatternKind = `issue-${number}`
declare const pattern: Branch<{ kind: PatternKind }, string>
// @ts-expect-error — открытый шаблон отвергается при выборе пути
pattern.branchBy('kind')
declare const mixedKinds: Branch<{ common: { kind: 'ready' | PatternKind } }, string>
// @ts-expect-error — открытый вариант делает недопустимым весь вложенный дискриминатор
mixedKinds.branchBy('common.kind')
declare const overlap: Branch<{ kind: 'issue-1'; id: string } | { kind: PatternKind; message: string }, string>
// @ts-expect-error — конкретный литерал в одном варианте не закрывает шаблон другого
overlap.branchBy('kind')

// Номер задачи доступен в условии и маппере выбранного плеча.
declare const issues: Branch<{ kind: 'ready' } | { kind: 'issue'; id: number }, number>
declare const issueId: number
issues.branchBy('kind').case('issue').when(x => x.id === issueId)
  .map(x => x.id).end().otherwise().fail()

// Для каждого сегмента требуется объявленное поле во всех вариантах.
declare const indexed: Branch<Record<string, CommonKind>, 'ready'>
// @ts-expect-error — kind известен только через строковый индекс
indexed.branchBy('kind')
declare const indexedParent: Branch<Record<string, MutableCommon>, 'ready'>
// @ts-expect-error — промежуточный сегмент common известен только через индекс
indexedParent.branchBy('common.kind')
declare const indexedChild: Branch<{ common: Record<string, CommonKind> }, 'ready'>
// @ts-expect-error — вложенное поле kind известно только через индекс
indexedChild.branchBy('common.kind')
declare const partlyNamed: Branch<{ common: MutableCommon | Record<string, CommonKind> }, 'ready'>
// @ts-expect-error — у одного варианта kind известен только через индекс
partlyNamed.branchBy('common.kind')
declare const patternedIndex: Branch<Record<`field-${string}`, CommonKind>, 'ready'>
// @ts-expect-error — шаблонный индекс не гарантирует наличия поля
patternedIndex.branchBy('field-kind')
declare const optionalKind: Branch<{ kind?: CommonKind; [key: string]: unknown }, 'ready'>
// @ts-expect-error — явно объявленное поле необязательно
optionalKind.branchBy('kind')

declare const numberKeyPath: Branch<{ common: { 0: 'a' } }, 'a'>
// @ts-expect-error — числовой ключ не является строковым сегментом пути
numberKeyPath.branchBy('common.0')
declare const stringKeyPath: Branch<{ common: { '0': 'a' } }, 'a'>
stringKeyPath.branchBy('common.0').case('a').map(x => x.common['0']).end().exhaustive()

type NamedIndexed = { kind: CommonKind; [key: string]: unknown }
declare const withIndex: Branch<NamedIndexed, 'ready'>
withIndex.branchBy('kind').case('ready').map(x => x.kind).end().otherwise().fail()
declare const nestedIndex: Branch<{ common: NamedIndexed; [key: string]: unknown }, 'ready'>
nestedIndex.branchBy('common.kind').case('ready').map(x => x.common.kind).end().otherwise().fail()
declare const finiteRecord: Branch<Record<'kind', CommonKind>, 'ready'>
finiteRecord.branchBy('kind').case('ready').map(x => x.kind).end().otherwise().fail()

// Внешняя ссылка сохраняет исходный тип после сужения в колбэке.
const original: MutableCommon = { kind: 'ready' }
const reportWithAlias = { common: original }
pipe<string, 'ready'>().then(() => reportWithAlias).branchBy('common.kind')
  .case('ready').map(x => {
    const selected = x.common
    reportWithAlias.common = { kind: 'ready' }
    original.kind = 'escalate'
    return selected
  }).map(selected => selected.kind).end().otherwise().fail()

// Сужение сохраняет совместимость с исходным классом и сигнатуру вызова.
declare class ClassResult {
  private token: number
  readonly kind: CommonKind
}
declare const classSource: Branch<ClassResult, string>
declare const consumeClass: (value: ClassResult) => string
classSource.branchBy('kind').case('ready').map(consumeClass).end().otherwise().fail()

type CallableResult = { (): string; kind: CommonKind }
declare const callable: Branch<CallableResult, string>
callable.branchBy('kind').case('ready').map(x => x()).end().otherwise().fail()

declare class ClassReport {
  private token: number
  readonly common: ClassResult | { kind: 'other' }
}
declare const classReport: Branch<ClassReport, 'ready'>
classReport.branchBy('common.kind').case('ready').map(x => {
  const report: ClassReport = x
  consumeClass(x.common)
  // @ts-expect-error — поле дискриминатора остаётся доступным только для чтения
  x.common.kind = 'ready'
  // @ts-expect-error — промежуточное поле сохраняет readonly
  x.common = x.common
  return x.common.kind
}).end().otherwise().fail()

// Для обычного дискриминатора бренд аргумента уточняет только сам аргумент.
type ReadyKey = 'ready' & { readonly brand: unique symbol }
declare const brandedField: Branch<{ kind: ReadyKey; ticket: number }, string>
// @ts-expect-error — брендированное поле не является строковым литералом
brandedField.branchBy('kind')
type MixedField =
  | { kind: ReadyKey; ticket: number }
  | { kind: 'ready'; id: string }
  | { kind: 'escalate'; reason: string }
declare const mixedField: Branch<MixedField, string>
// @ts-expect-error — бренд в одном из вариантов исключает путь уже в branchBy
mixedField.branchBy('kind')

declare const brandedReady: ReadyKey
const readyKey = 'ready'
const byBrand = source.branchBy('common.kind').case(brandedReady).map(x => {
  type Selected = Expect<Equal<typeof x.common.kind, 'ready'>>
  // @ts-expect-error — бренд ключа не переносится на данные действия
  const branded: ReadyKey = x.common.kind
  return x.common.id
}).end()
type AfterBrand = Expect<Equal<typeof byBrand.exhaustive.missing, 'escalate'>>
// @ts-expect-error — ready уже указан через брендированный аргумент
byBrand.case('ready')
byBrand.case('escalate').fail().exhaustive()
const byConst = source.branchBy('common.kind').case(readyKey).fail()
// @ts-expect-error — тот же литерал с брендом после константы
byConst.case(brandedReady)
byConst.case('escalate').fail().exhaustive()

type OtherReadyKey = 'ready' & { readonly other: unique symbol }
declare const eitherReadyKey: ReadyKey | OtherReadyKey
const byEitherBrand = source.branchBy('common.kind').case(eitherReadyKey).map(x => {
  type Selected = Expect<Equal<typeof x.common.kind, 'ready'>>
  return x.common.id
}).end()
type AfterEitherBrand = Expect<Equal<typeof byEitherBrand.exhaustive.missing, 'escalate'>>
// @ts-expect-error — оба бренда выбрали ready
byEitherBrand.case('ready')
byEitherBrand.case('escalate').fail().exhaustive()

declare const impossible: never
// @ts-expect-error — явный путь ведёт к string вместо литерального дискриминатора
source.branchBy<'runId'>(impossible)
// @ts-expect-error — выведенный never не определяет путь
source.branchBy(impossible)
// @ts-expect-error — объединение путей не задаёт один путь
either.branchBy<'kind' | 'other'>(impossible)
source.branchBy<'common.kind'>(impossible)
// @ts-expect-error — явный never не определяет ни одного литерала
source.branchBy('common.kind').case<never>(impossible)
// @ts-expect-error — выведенный never тоже не определяет литерал
source.branchBy('common.kind').case(impossible)
declare const singleton: Branch<{ kind: 'ready' }, string>
// @ts-expect-error — даже при единственном варианте never не является выбором
singleton.branchBy('kind').case(impossible)
singleton.branchBy('kind').case(eitherReadyKey).fail().exhaustive()

// Явный параметр задаёт литерал для покрытия. Выражение типа never ему присваивается.
const explicitReady = source.branchBy('common.kind').case<'ready'>(impossible).fail()
type RemainingAfterExplicit = Expect<Equal<typeof explicitReady.exhaustive.missing, 'escalate'>>
// @ts-expect-error — явный ready оставляет escalate непокрытым
explicitReady.exhaustive()
// @ts-expect-error — явный ready уже учтён
explicitReady.case('ready')
explicitReady.case('escalate').fail().exhaustive()
