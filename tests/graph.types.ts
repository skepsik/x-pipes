import { pipe } from 'x-pipes'
import type { Machine, Node, Pipe, Source } from 'x-pipes'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? true
  : false
type Expect<T extends true> = T

type PipeArguments = Expect<Equal<Parameters<typeof pipe>, []>>

{
  const graph = pipe<number, string>()
  const failed = graph.fail()
  type Failed = Expect<Equal<typeof failed, void>>
  // @ts-expect-error — причина поступает с ребра, а не из аргумента
  graph.fail('reason')
  // @ts-expect-error — number не входит в string
  graph.end()

  graph.node((n: number) => n).fail()
  graph.then((n) => Promise.resolve(n)).fail()
  graph.map((n) => Promise.resolve(n)).map((value) => ({ value })).fail()
}

{
  const graph = pipe<void, void>()
  type Graph = Expect<Equal<typeof graph, Pipe<void, void>>>
  const node = graph.node((value: void) => value)
  type Action = Expect<Equal<typeof node, Node<void, void, void>>>
  node.in()
  node.end()
  graph.to(node)
  const machine = graph.compile()
  type Definition = Expect<Equal<typeof machine, Machine<void, void>>>
  const result = machine.start()
  type Result = Expect<Equal<typeof result, Promise<void>>>
}

{
  const graph = pipe<unknown, unknown>()
  const source = graph.then((value) => value)
  type WideActionConnectors = Expect<Equal<keyof typeof source, keyof Source<unknown, unknown> | 'branchBy'>>
  const wideSource: Source<unknown, unknown> = source
  source.end()
  graph.node((): object => ({})).end()
}

type Thenable = { then(resolve: (value: number) => void): void }
type LabeledThenable = Thenable & { label: string }

{
  const graph = pipe<LabeledThenable, LabeledThenable>()
  graph.end()
  const machine = graph.compile()
  type AsyncStart = Expect<Equal<typeof machine.start, (input: LabeledThenable) => Promise<number>>>

  const node = graph.node((input: LabeledThenable) => input)
  type AsyncNode = Expect<Equal<typeof node, Node<LabeledThenable, number, LabeledThenable>>>
}

{
  const graph = pipe<number, string | Promise<number>>()
  graph.map((n) => Promise.resolve(n)).end()
  const result = graph.compile().start(7)
  type Result = Expect<Equal<typeof result, Promise<string | number>>>
}

{
  const graph = pipe<number, { then: 7 }>()
  graph.map((): { then: 7 } => ({ then: 7 })).end()
  const result = graph.compile().start(7)
  type Result = Expect<Equal<typeof result, Promise<{ then: 7 }>>>
}

{
  const wide = pipe<string, string>()
  const narrow = pipe<'ok', string>()
  const wideNode = wide.node((value: string) => value)
  const narrowNode = wide.node((value: 'ok'): string => value)
  const acceptsNarrow: typeof narrowNode = wideNode
  // @ts-expect-error — узкий вход узла не принимает произвольную строку
  const acceptsWide: typeof wideNode = narrowNode
  // @ts-expect-error — string не входит в 'ok'
  wide.to(narrowNode)
  // @ts-expect-error — преобразования передаются через map
  wide.to(wideNode, (value: string) => value)
  // @ts-expect-error — преобразования передаются через map
  wide.end((value: string) => value)
  // @ts-expect-error — преобразования передаются через map
  wide.then((value) => value, (value: string) => value)
  narrow.to(wideNode)

  const broadMachine = wide.compile()
  const narrowMachine = narrow.compile()
  // @ts-expect-error — узкий start не принимает произвольную строку
  const broadStart: Pick<typeof broadMachine, 'start'> = narrowMachine
}
