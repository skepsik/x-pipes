import { pipe } from 'x-pipes'
import type { Source } from 'x-pipes'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
type Expect<T extends true> = T

declare function extractOrder(raw: { text: string }): { name: string };
declare function saveOrder(order: { name: string }): Promise<{ id: string }>;
declare function parse(n: number): boolean;
declare function onlyString(s: string): string;

{
  const g = pipe<{ text: string }, string>()

  g.map((raw) => {
    type Input = Expect<Equal<typeof raw, { text: string }>>
    return raw.text
  })
    .map((text) => {
      type Input = Expect<Equal<typeof text, string>>
      return { name: text }
    })
    .then((order) => {
      type Input = Expect<Equal<typeof order, { name: string }>>
      return order.name
    })
    .map((name) => {
      type Input = Expect<Equal<typeof name, string>>
      return name
    })
    .end()
}

{
  const g = pipe<{ text: string }, { id: string }>()
  g.map(extractOrder)
    .then(saveOrder)
    .then((report) => {
      type Input = Expect<Equal<typeof report, { id: string }>>
      return report
    })
    .end()

  // @ts-expect-error — number не принимает { text: string }
  g.then(parse)
  g.map((raw) => raw.text.length).then(parse)
}

{
  const g = pipe<string | number, string>()
  const wide = g.node((value: string | number) => String(value))
  const narrow = g.node(onlyString)
  g.to(wide)
  g.map((value) => String(value)).to(narrow)
  // @ts-expect-error — одного совместимого члена объединения мало
  g.to(narrow)
}

{
  const g = pipe<{ text: string }, string>()
  const named = g.node((user: { name: string }) => user.name)
  g.map((src) => ({ name: src.text, extra: 1 })).to(named)

  const numbered = g.node((user: { name: number }) => user.name)
  // @ts-expect-error — name: string не соответствует name: number
  g.map((src) => ({ name: src.text })).to(numbered)

  // @ts-expect-error — в возврате нет name
  g.map(() => ({})).to(named)

  g.map((src) => ({ name: src.text })).to(
    g.node((user) => {
      type NodeInput = Expect<Equal<typeof user, { name: string }>>
      return user.name
    }),
  )
}

{
  const g = pipe<number, void>()
  // @ts-expect-error — string не подходит к void
  g.map((n) => String(n)).end()
}

{
  const g = pipe<string, string>()
  g.map(async (text) => text.length).then((n) => {
    type Input = Expect<Equal<typeof n, Promise<number>>>
    return String(n)
  })
}

{
  const g = pipe<number, string>()
  const source = Math.random() < 0.5 ? g.map((x) => String(x)) : g.map((x) => x)
  type End = Expect<Equal<typeof source.end, (() => void) | {
    readonly error: 'Source output is incompatible with graph output'
    readonly actual: number
    readonly expected: string
  }>>
  // @ts-expect-error — в одной ветке Source<number, string> не допускает end()
  source.end()
}

declare const stringSource: Source<string, string>
declare const numberSource: Source<number, number>
declare const incompatibleSource: Source<string, number>

const compatibleUnion = Math.random() < 0.5 ? stringSource : numberSource
compatibleUnion.end()

const incompatibleUnion = Math.random() < 0.5 ? stringSource : incompatibleSource
// @ts-expect-error — один из источников несовместим со своим Out
incompatibleUnion.end()

{
  const g = pipe<number, string>()
  const source = g.map((x) => Math.random() < 0.5 ? String(x) : x)
  // @ts-expect-error — внутри одного Source весь string | number должен входить в string
  source.end()
}

{
  const g = pipe<number, string | number>()
  const source = Math.random() < 0.5 ? g.map(String) : g.map((x) => x)
  source.end()
}

{
  const g = pipe<number, string | number>()
  g.map((x) => Math.random() < 0.5 ? String(x) : x).end()
}

{
  const g = pipe<'ok', string>()
  const p = g.node((value: string): 'ok' => 'ok')
  g.to(p)
  p.to(p)
}

{
  const g = pipe<'ok' | number, string>()
  const p = g.node((value: string): 'ok' | number => value === 'ok' ? 1 : 'ok')
  // @ts-expect-error — вход графа допускает число, а узел принимает только строки
  g.to(p)
  // @ts-expect-error — тот же стык при возврате в узел
  p.to(p)
}
