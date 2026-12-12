import { pipe } from 'x-pipes'
import type { Place } from '../dist/types.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? true
  : false
type Expect<T extends true> = T

{
  pipe<undefined, object>()
  pipe<unknown, string>()
  pipe<object, string>()
  pipe<object, object>()
  pipe<Promise<number>, string>()
  pipe<undefined, Promise<string>>({ sync: true })

  // @ts-expect-error — void на входе
  pipe<void, string>()
  // @ts-expect-error — void в объединении на входе
  pipe<string | void, string>()
  // @ts-expect-error — void в объединении на выходе
  pipe<undefined, string | void>()
  // @ts-expect-error — Promise в объединении на выходе без флага
  pipe<undefined, string | Promise<number>>()
  // @ts-expect-error — пустой литерал не задаёт режим
  pipe<undefined, string>({})
  // @ts-expect-error — void на входе синхронного графа
  pipe<void, string>({ sync: true })
  // @ts-expect-error — void на выходе синхронного графа
  pipe<undefined, string | void>({ sync: true })
  // @ts-expect-error — аргумент допускает только литерал true
  pipe<undefined, string>({ sync: false })
  const flag: boolean = Boolean(7)
  // @ts-expect-error — boolean не задаёт режим
  pipe<undefined, string>({ sync: flag })
  const empty: {} = {}
  // @ts-expect-error — тип {} не задаёт режим
  pipe<undefined, string>(empty)
  const erased: {} = { sync: true }
  // @ts-expect-error — тип аргумента не сохраняет sync
  pipe<undefined, string>(erased)
}

// @ts-expect-error — void как вход места
type VoidPlaceInput = Place<void, string, string, false>
// @ts-expect-error — void как выход графа у места
type VoidPlaceResult = Place<unknown, string, void, false>

declare const narrowPlace: Place<'ok', string, string, false>
declare const widePlace: Place<string, string, string, false>
declare const syncPlace: Place<string, string, string, true>
// @ts-expect-error — узкий вход места не заменяет широкий
const wideFromNarrow: typeof widePlace = narrowPlace
// @ts-expect-error — широкий вход места не заменяет узкий
const narrowFromWide: typeof narrowPlace = widePlace
// @ts-expect-error — синхронное место не заменяет асинхронное
const asyncFromSync: typeof widePlace = syncPlace
// @ts-expect-error — асинхронное место не заменяет синхронное
const syncFromAsync: typeof syncPlace = widePlace
// @ts-expect-error — проверяем контравариантность in отдельно от марки места
const wideIn: Pick<typeof widePlace, 'in'> = narrowPlace

{
  const asyncGraph = pipe<number, number>()
  const asyncPlace = asyncGraph.place((n: number) => n)
  asyncPlace.then(async (n) => n + 1).then((n: number) => n).end()

  const syncGraph = pipe<number, number>({ sync: true })
  const place = syncGraph.place((n: number) => n)
  const tail = place.then(async (n) => n + 1)
  // @ts-expect-error — синхронное ребро передаёт Promise<number>
  tail.then((n: number) => n)
  tail.then((n) => {
    type StepInput = Expect<Equal<typeof n, Promise<number>>>
    return 1
  }).end()
}

{
  pipe<number, number>().end()
  pipe<number, number>().end((n) => n + 1)
  const wide = pipe<number, string>()
  const narrow = pipe<number, 'ok'>()
  // @ts-expect-error — number не входит в string
  wide.end()
  wide.end(() => 'other')
  // @ts-expect-error — map узкого end обязан вернуть 'ok'
  narrow.end(() => 'other')
  narrow.end(() => 'ok')
  // @ts-expect-error — узкий end не принимает все map широкого end
  const wideEnd: Pick<typeof wide, 'end'> = narrow

  const union = pipe<string | number, string>()
  // @ts-expect-error — совместимости только string недостаточно
  union.end()
  union.end((n) => String(n))
}

{
  const wide = pipe<string, string>()
  const narrow = pipe<'ok', string>()
  // @ts-expect-error — широкий хвост нельзя использовать там, где .to допускает узкую цель без map
  const narrowTo: Pick<typeof narrow, 'to'> = wide
  wide.to(widePlace)
  wide.to(widePlace, (value) => value.toUpperCase())
  // @ts-expect-error — string не входит в 'ok'
  wide.to(narrowPlace)
  wide.to(narrowPlace, (): 'ok' => 'ok')

  const union = pipe<string | number, string>()
  // @ts-expect-error — совместимости только string недостаточно
  union.to(widePlace)
  union.to(widePlace, (value) => String(value))
}

{
  const graph = pipe<unknown, number>()
  // @ts-expect-error — выведенный возврат unknown
  graph.then((x: unknown) => x)
  // @ts-expect-error — объявленный возврат unknown
  graph.then((): unknown => 7)
  // @ts-expect-error — объявленный возврат object
  graph.then((): object => ({}))
  // @ts-expect-error — объявленный возврат {}
  graph.then((): {} => ({}))
  // @ts-expect-error — объявленный возврат unknown | number
  graph.then((): unknown | number => 7)
  // @ts-expect-error — Promise совместим с { catch: unknown }
  graph.then((): { catch: unknown } => ({ catch: null }))

  graph.then((x: unknown) => String(x))
  graph.then(() => 7)
  graph.then(() => Promise.resolve(7))
  graph.then(() => Promise.resolve<object>({}))
  graph.then(() => Promise.resolve<unknown>(7))
  graph.then((): number | Promise<number> => 7)
  graph.then((): Thenable => ({ then: (resolve) => resolve(7) }))
  graph.then((): LabeledThenable => ({ label: 'ok', then: (resolve) => resolve(7) }))
  graph.then<void>((): unknown => 7)
}

type Thenable = { then(resolve: (value: number) => void): void }
type LabeledThenable = Thenable & { label: string }

{
  const thenable = pipe<undefined, LabeledThenable>().compile()
  type AsyncStart = Expect<Equal<typeof thenable.start, (input: undefined) => Promise<number>>>
  thenable.start(undefined).then((value) => {
    type HandlerInput = Expect<Equal<typeof value, number>>
    // @ts-expect-error — обработчик получает разрешённое число, а не объект
    value.label
  })

  const string = pipe<number, string>().compile()
  string.start(7).then((value) => {
    type HandlerInput = Expect<Equal<typeof value, string>>
  })

  const nonCallableThen = pipe<undefined, { then: 7 }>().compile()
  nonCallableThen.start(undefined).then((value) => {
    type HandlerInput = Expect<Equal<typeof value, { then: 7 }>>
  })

  const sync = pipe<number, Promise<string>>({ sync: true }).compile()
  type SyncStart = Expect<Equal<typeof sync.start, (input: number) => Promise<string>>>
  const syncValue = pipe<number, string>({ sync: true }).compile()
  type SyncValueStart = Expect<Equal<typeof syncValue.start, (input: number) => string>>

  const wide = pipe<string, string>().compile()
  const narrow = pipe<'ok', string>().compile()
  // @ts-expect-error — узкий start не принимает произвольную строку
  const wideStart: Pick<typeof wide, 'start'> = narrow
}
