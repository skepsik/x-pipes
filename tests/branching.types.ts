/* eslint-disable
  @typescript-eslint/no-unsafe-call,
  @typescript-eslint/no-unsafe-return,
  @typescript-eslint/no-unused-expressions,
  @typescript-eslint/require-await,
  no-self-assign -- зонды с намеренно неверными выражениями */
import type { Node } from 'x-pipes';

import { pipe } from 'x-pipes';

type Branch<T, Out> = Node<unknown, T, Out>;

type Result =
  | { id: string; kind: 'ready'; round: number }
  | { kind: 'escalate'; message: string };
declare function checkIssue(issue: string): Promise<Result>;

function configure(node: Node<string, Result, string>) {
  // @ts-expect-error — в результате действия нет такого поля
  node.branchBy('missing');
  node
    .branchBy('kind')
    .case('ready')
    .map((result) => {
      // @ts-expect-error — в ready отсутствует message
      result.message;
      return result.id;
    })
    .end()
    .case('escalate')
    .map((result) => result.message)
    .end()
    .exhaustive();
}
configure(pipe<string, string>().node(checkIssue));

const g = pipe<string, string>();
const check = g.node((issue: string): Promise<Result> => checkIssue(issue));
const retry = g.node((id: string) => id);
const report = g.node((message: string) => message);

g.to(check);
retry.to(check);
report.end();

check
  .branchBy('kind')
  .case('ready')
  .when((result) => result.round < 2)
  .map((result) => result.id)
  .to(retry)
  .when((result) => result.round >= 2)
  .map((result) => result.id)
  .end()
  .case('escalate')
  .map((result) => result.message)
  .to(report)
  .otherwise()
  .map(() => 'No route')
  .end();

type Escalate = { kind: 'escalate'; message: string };
type Ready = { id: string; kind: 'ready' };
type Report = { common: Escalate | Ready; runId: string };

declare function inspect(input: string): Promise<Report>;

const graph = pipe<string, string>();
const save = graph.node((data: { id: string; runId: string }) => data.id);
save.end();

const source = graph.then(inspect);
source
  .branchBy('common.kind')
  .case('ready')
  .when((result) => result.common.id.length > 0)
  .andWhen((result) => result.runId.length > 0)
  .map((result) => ({ id: result.common.id, runId: result.runId }))
  .to(save)
  .case('escalate')
  .map((result) => result.common.message)
  .end()
  .otherwise()
  .map((result) => result.runId)
  .end();

// Независимые проверки типов. Каждая цепочка описывает отдельную сборку.
const savedBuilder = source.branchBy('common.kind');
const afterReadyArm = savedBuilder.case('ready').fail();
// @ts-expect-error — возвращённый сборщик уже учитывает ready
afterReadyArm.case('ready');
// Тип сохранённой ссылки прежний. Занятость точки проверяется при сборке.
savedBuilder.case('ready').fail();

// @ts-expect-error — ветвление на входе
graph.branchBy('kind');
// @ts-expect-error — путь отсутствует
source.branchBy('common.missing');
// @ts-expect-error — пустой сегмент
source.branchBy('common..kind');
// @ts-expect-error — широкий string
source.branchBy('runId');
// @ts-expect-error — неизвестный литерал
source.branchBy('common.kind').case('unknown');
source
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.runId)
  .end()
  // @ts-expect-error — повтор литерала
  .case('ready');
source
  .branchBy('common.kind')
  .case('ready')
  // @ts-expect-error — в ready отсутствует message
  .map((x) => x.common.message);
source
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.runId)
  .end()
  .otherwise()
  // @ts-expect-error — otherwise видит оба варианта
  .map((x) => x.common.id);
// @ts-expect-error — тип источника плеча не подходит save
source.branchBy('common.kind').case('ready').to(save);
source
  .branchBy('common.kind')
  .case('ready')
  .map(async (x) => x.runId)
  // @ts-expect-error — промис маппера не раскрывается
  .end();

type Outer =
  { common: Escalate; reason: string } | { common: Ready; ticket: number };
declare const outer: Branch<Outer, string>;
outer
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.ticket)
  .map(String)
  .end();
outer
  .branchBy('common.kind')
  .case('ready')
  // @ts-expect-error — внешний вариант с reason исключён
  .map((x) => x.reason);
declare const bad: Branch<Report | { common: { other: number } }, string>;
// @ts-expect-error — путь есть только у одного варианта
bad.branchBy('common.kind');
declare const mixed: Branch<{ common: { kind: 1 | 'ok' } }, string>;
// @ts-expect-error — числовой вариант листа
mixed.branchBy('common.kind');
declare const optional: Branch<{ common?: Ready }, string>;
// @ts-expect-error — промежуточный сегмент допускает undefined
optional.branchBy('common.kind');
declare const deep: Branch<{ a: { b: { kind: 'fail' | 'ok' } } }, 'ok'>;
deep
  .branchBy('a.b.kind')
  .case('ok')
  .map((x) => x.a.b.kind)
  .end();

declare const key: 'kind' | 'other';
declare const either: Branch<{ kind: 'yes'; other: 'no' }, string>;
// @ts-expect-error — путь должен быть одним литералом
either.branchBy(key);
declare const value: 'escalate' | 'ready';
// @ts-expect-error — case принимает один литерал
source.branchBy('common.kind').case(value);
retry
  .then(inspect)
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.runId)
  .end();

type Equal<A, B> = [A, B] extends [B, A] ? true : false;
type Expect<T extends true> = T;

type MappedResult =
  | { route: { id: string; label: 'accept' } }
  | { route: { label: 'reject'; message: string } };
declare function classify(result: Result): MappedResult;

const mappedNode = check
  .map((result) => ({ result }))
  .map((value) => classify(value.result));
// @ts-expect-error — путь исходного действия отсутствует у результата последнего маппера
mappedNode.branchBy('kind');
// @ts-expect-error — промежуточный результат больше недоступен
mappedNode.branchBy('result.kind');
// @ts-expect-error — литерал проверяется по результату последнего маппера
mappedNode.branchBy('route.label').case('ready');
const mappedCases = mappedNode
  .branchBy('route.label')
  .case('accept')
  .when((x) => {
    type _Label = Expect<Equal<typeof x.route.label, 'accept'>>;
    return x.route.id.length > 0;
  })
  .andWhen((x) => {
    // @ts-expect-error — в accept нет message
    x.route.message;
    return x.route.id !== 'skip';
  })
  .map((x) => x.route.id)
  .end();
type _MissingMapped = Expect<
  Equal<typeof mappedCases.exhaustive.missing, 'reject'>
>;
// @ts-expect-error — reject ещё не указан
mappedCases.exhaustive();
mappedCases
  .case('reject')
  .map((x) => x.route.message)
  .end()
  .exhaustive();
mappedCases
  .otherwise()
  .map((x) => {
    type _FullMapped = Expect<Equal<typeof x, MappedResult>>;
    return x.route.label;
  })
  .end();

pipe<string, string>()
  .then(checkIssue)
  .map(classify)
  .branchBy('route.label')
  .case('accept')
  .map((x) => x.route.id)
  .end()
  .case('reject')
  .map((x) => x.route.message)
  .end()
  .exhaustive();
// @ts-expect-error — промис, возвращённый маппером, не раскрывается
check.map(async (x) => classify(x)).branchBy('route.label');
// @ts-expect-error — маппер на входе графа не открывает ветвление
graph.map(() => ({ label: 'accept' as const })).branchBy('label');
mappedNode
  .branchBy('route.label')
  .case('accept')
  .map((x) => x.route)
  // @ts-expect-error — маппер в плече не открывает ветвление
  .branchBy('label');

const complete = source
  .branchBy('common.kind')
  .case('ready')
  .map((x) => ({ id: x.common.id, runId: x.runId }))
  .to(save)
  .case('escalate')
  .map((x) => x.common.message)
  .end();
const _closed = complete.exhaustive();
type _Closed = Expect<Equal<typeof _closed, void>>;

type Extended = Report | { common: { kind: 'pending' }; runId: string };
declare const extended: Branch<Extended, string>;
const incomplete = extended
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.common.id)
  .end()
  .case('escalate')
  .map((x) => x.common.message)
  .end();
type _CoverageError = Expect<
  Equal<typeof incomplete.exhaustive.error, 'Non-exhaustive branching'>
>;
type _Missing = Expect<Equal<typeof incomplete.exhaustive.missing, 'pending'>>;
// @ts-expect-error — в расширенном типе добавился pending
incomplete.exhaustive();

const guarded = check
  .branchBy('kind')
  .case('ready')
  .when((x) => x.round < 2)
  .andWhen((x) => !!x.id)
  .map((x) => x.id)
  .to(retry)
  .when((x) => x.round >= 2)
  .map((x) => x.id)
  .end()
  .case('escalate')
  .map((x) => x.message)
  .end();
guarded.exhaustive();
// @ts-expect-error — литерал уже использован, хотя покрытие условное
guarded.case('ready');

const fallback = guarded.otherwise();
// @ts-expect-error — otherwise уже выбран
fallback.exhaustive();
// @ts-expect-error — открытое плечо требуется сначала закрыть
source.branchBy('common.kind').case('ready').exhaustive();
const eitherBuilder = Math.random() ? complete : incomplete;
// @ts-expect-error — проверка должна пройти у каждого возможного сборщика
eitherBuilder.exhaustive();

const firstCase = source.branchBy('common.kind');
// @ts-expect-error — сначала требуется case
firstCase.otherwise();
const openArm = firstCase.case('ready');
// @ts-expect-error — branchBy есть только на выходе действия
openArm.branchBy('common.kind');
// @ts-expect-error — в плече нельзя создать действие
openArm.then(inspect);
// @ts-expect-error — when видит только ready
openArm.when((x) => !!x.common.message);
// @ts-expect-error — when должен вернуть boolean
openArm.when((x) => x.common.id);
const conditional = openArm.when((x) => !!x.common.id);
// @ts-expect-error — andWhen видит только ready
conditional.andWhen((x) => !!x.common.message);
// @ts-expect-error — andWhen должен вернуть boolean
conditional.andWhen(async (x) => !!x.common.id);
const _mappedArm = conditional.map((x) => x.common.id);
type _MappedConnectors = Expect<
  Equal<keyof typeof _mappedArm, 'end' | 'fail' | 'map' | 'to'>
>;
const fallbackArm = complete.otherwise();
const _fallbackMapped = fallbackArm.map((x) => {
  type _FullResult = Expect<Equal<typeof x, Report>>;
  return x.runId;
});
type _FallbackConnectors = Expect<
  Equal<keyof typeof _fallbackMapped, 'end' | 'fail' | 'map' | 'to'>
>;

pipe<string, number>().fail();
pipe<string, number>().then(checkIssue).fail();
pipe<string, number>()
  .map((x) => Promise.resolve(x))
  .fail();
source
  .branchBy('common.kind')
  .case('ready')
  .fail()
  .case('escalate')
  .map((x) => x.common.message)
  .fail()
  .exhaustive();
const _failed = source
  .branchBy('common.kind')
  .case('ready')
  .fail()
  .otherwise()
  .fail();
type _Failed = Expect<Equal<typeof _failed, void>>;
// @ts-expect-error — fail принимает причину только с ребра
pipe<string, number>().fail('error');

// Контрольные случаи: конечный шаблон и явно объявленный вложенный ключ.
type FiniteKind = `issue-${1 | 2}`;
declare const finite: Branch<{ kind: FiniteKind }, string>;
const firstIssue = finite.branchBy('kind').case('issue-1').fail();
type _RemainingIssue = Expect<
  Equal<typeof firstIssue.exhaustive.missing, 'issue-2'>
>;
firstIssue.case('issue-2').fail().exhaustive();

type CommonKind = 'escalate' | 'ready';
type MutableCommon = { kind: CommonKind };
declare const named: Branch<{ common: MutableCommon }, 'ready'>;
named
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.common.kind)
  .end();

type PatternKind = `issue-${number}`;
declare const pattern: Branch<{ kind: PatternKind }, string>;
// @ts-expect-error — открытый шаблон отвергается при выборе пути
pattern.branchBy('kind');
declare const mixedKinds: Branch<
  { common: { kind: 'ready' | PatternKind } },
  string
>;
// @ts-expect-error — открытый вариант делает недопустимым весь вложенный дискриминатор
mixedKinds.branchBy('common.kind');
declare const overlap: Branch<
  { id: string; kind: 'issue-1' } | { kind: PatternKind; message: string },
  string
>;
// @ts-expect-error — конкретный литерал в одном варианте не закрывает шаблон другого
overlap.branchBy('kind');

// Номер задачи доступен в условии и маппере выбранного плеча.
declare const issues: Branch<
  { id: number; kind: 'issue' } | { kind: 'ready' },
  number
>;
declare const issueId: number;
issues
  .branchBy('kind')
  .case('issue')
  .when((x) => x.id === issueId)
  .map((x) => x.id)
  .end()
  .otherwise()
  .fail();

// Для каждого сегмента требуется объявленное поле во всех вариантах.
declare const indexed: Branch<Record<string, CommonKind>, 'ready'>;
// @ts-expect-error — kind известен только через строковый индекс
indexed.branchBy('kind');
declare const indexedParent: Branch<Record<string, MutableCommon>, 'ready'>;
// @ts-expect-error — промежуточный сегмент common известен только через индекс
indexedParent.branchBy('common.kind');
declare const indexedChild: Branch<
  { common: Record<string, CommonKind> },
  'ready'
>;
// @ts-expect-error — вложенное поле kind известно только через индекс
indexedChild.branchBy('common.kind');
declare const partlyNamed: Branch<
  { common: MutableCommon | Record<string, CommonKind> },
  'ready'
>;
// @ts-expect-error — у одного варианта kind известен только через индекс
partlyNamed.branchBy('common.kind');
declare const patternedIndex: Branch<
  Record<`field-${string}`, CommonKind>,
  'ready'
>;
// @ts-expect-error — шаблонный индекс не гарантирует наличия поля
patternedIndex.branchBy('field-kind');
declare const optionalKind: Branch<
  { [key: string]: unknown; kind?: CommonKind },
  'ready'
>;
// @ts-expect-error — явно объявленное поле необязательно
optionalKind.branchBy('kind');

declare const numberKeyPath: Branch<{ common: { 0: 'a' } }, 'a'>;
// @ts-expect-error — числовой ключ не является строковым сегментом пути
numberKeyPath.branchBy('common.0');
declare const stringKeyPath: Branch<{ common: { '0': 'a' } }, 'a'>;
stringKeyPath
  .branchBy('common.0')
  .case('a')
  .map((x) => x.common['0'])
  .end()
  .exhaustive();

type NamedIndexed = { [key: string]: unknown; kind: CommonKind };
declare const withIndex: Branch<NamedIndexed, 'ready'>;
withIndex
  .branchBy('kind')
  .case('ready')
  .map((x) => x.kind)
  .end()
  .otherwise()
  .fail();
declare const nestedIndex: Branch<
  { [key: string]: unknown; common: NamedIndexed },
  'ready'
>;
nestedIndex
  .branchBy('common.kind')
  .case('ready')
  .map((x) => x.common.kind)
  .end()
  .otherwise()
  .fail();
declare const finiteRecord: Branch<Record<'kind', CommonKind>, 'ready'>;
finiteRecord
  .branchBy('kind')
  .case('ready')
  .map((x) => x.kind)
  .end()
  .otherwise()
  .fail();

// Внешняя ссылка сохраняет исходный тип после сужения в колбэке.
const original: MutableCommon = { kind: 'ready' };
const reportWithAlias = { common: original };
pipe<string, 'ready'>()
  .then(() => reportWithAlias)
  .branchBy('common.kind')
  .case('ready')
  .map((x) => {
    const selected = x.common;
    reportWithAlias.common = { kind: 'ready' };
    original.kind = 'escalate';
    return selected;
  })
  .map((selected) => selected.kind)
  .end()
  .otherwise()
  .fail();

// Сужение сохраняет совместимость с исходным классом и сигнатуру вызова.
declare class ClassResult {
  readonly kind: CommonKind;
  private token: number;
}
declare const classSource: Branch<ClassResult, string>;
declare const consumeClass: (value: ClassResult) => string;
classSource
  .branchBy('kind')
  .case('ready')
  .map(consumeClass)
  .end()
  .otherwise()
  .fail();

type CallableResult = { (): string; kind: CommonKind };
declare const callable: Branch<CallableResult, string>;
callable
  .branchBy('kind')
  .case('ready')
  .map((x) => x())
  .end()
  .otherwise()
  .fail();

declare class ClassReport {
  readonly common: ClassResult | { kind: 'other' };
  private token: number;
}
declare const classReport: Branch<ClassReport, 'ready'>;
classReport
  .branchBy('common.kind')
  .case('ready')
  .map((x) => {
    const _report: ClassReport = x;
    consumeClass(x.common);
    // @ts-expect-error — поле дискриминатора остаётся доступным только для чтения
    x.common.kind = 'ready';
    // @ts-expect-error — промежуточное поле сохраняет readonly
    x.common = x.common;
    return x.common.kind;
  })
  .end()
  .otherwise()
  .fail();

// Для обычного дискриминатора бренд аргумента уточняет только сам аргумент.
type ReadyKey = 'ready' & { readonly brand: unique symbol };
declare const brandedField: Branch<{ kind: ReadyKey; ticket: number }, string>;
// @ts-expect-error — брендированное поле не является строковым литералом
brandedField.branchBy('kind');
type MixedField =
  | { id: string; kind: 'ready' }
  | { kind: 'escalate'; reason: string }
  | { kind: ReadyKey; ticket: number };
declare const mixedField: Branch<MixedField, string>;
// @ts-expect-error — бренд в одном из вариантов исключает путь уже в branchBy
mixedField.branchBy('kind');

declare const brandedReady: ReadyKey;
const readyKey = 'ready';
const byBrand = source
  .branchBy('common.kind')
  .case(brandedReady)
  .map((x) => {
    type _Selected = Expect<Equal<typeof x.common.kind, 'ready'>>;
    // @ts-expect-error — бренд ключа не переносится на данные действия
    const _branded: ReadyKey = x.common.kind;
    return x.common.id;
  })
  .end();
type _AfterBrand = Expect<Equal<typeof byBrand.exhaustive.missing, 'escalate'>>;
// @ts-expect-error — ready уже указан через брендированный аргумент
byBrand.case('ready');
byBrand.case('escalate').fail().exhaustive();
const byConst = source.branchBy('common.kind').case(readyKey).fail();
// @ts-expect-error — тот же литерал с брендом после константы
byConst.case(brandedReady);
byConst.case('escalate').fail().exhaustive();

type OtherReadyKey = 'ready' & { readonly other: unique symbol };
declare const eitherReadyKey: OtherReadyKey | ReadyKey;
const byEitherBrand = source
  .branchBy('common.kind')
  .case(eitherReadyKey)
  .map((x) => {
    type _Selected = Expect<Equal<typeof x.common.kind, 'ready'>>;
    return x.common.id;
  })
  .end();
type _AfterEitherBrand = Expect<
  Equal<typeof byEitherBrand.exhaustive.missing, 'escalate'>
>;
// @ts-expect-error — оба бренда выбрали ready
byEitherBrand.case('ready');
byEitherBrand.case('escalate').fail().exhaustive();

declare const impossible: never;
// @ts-expect-error — явный путь ведёт к string вместо литерального дискриминатора
source.branchBy<'runId'>(impossible);
// @ts-expect-error — выведенный never не определяет путь
source.branchBy(impossible);
// @ts-expect-error — объединение путей не задаёт один путь
either.branchBy<'kind' | 'other'>(impossible);
source.branchBy<'common.kind'>(impossible);
// @ts-expect-error — явный never не определяет ни одного литерала
source.branchBy('common.kind').case<never>(impossible);
// @ts-expect-error — выведенный never тоже не определяет литерал
source.branchBy('common.kind').case(impossible);
declare const singleton: Branch<{ kind: 'ready' }, string>;
// @ts-expect-error — даже при единственном варианте never не является выбором
singleton.branchBy('kind').case(impossible);
singleton.branchBy('kind').case(eitherReadyKey).fail().exhaustive();

// Явный параметр задаёт литерал для покрытия. Выражение типа never ему присваивается.
const explicitReady = source
  .branchBy('common.kind')
  .case<'ready'>(impossible)
  .fail();
type _RemainingAfterExplicit = Expect<
  Equal<typeof explicitReady.exhaustive.missing, 'escalate'>
>;
// @ts-expect-error — явный ready оставляет escalate непокрытым
explicitReady.exhaustive();
// @ts-expect-error — явный ready уже учтён
explicitReady.case('ready');
explicitReady.case('escalate').fail().exhaustive();
