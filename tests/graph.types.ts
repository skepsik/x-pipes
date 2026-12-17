import type { Machine, Node, Pipe, Source } from 'x-pipes';

import { pipe } from 'x-pipes';

type _PipeArguments = Expect<Equal<Parameters<typeof pipe>, []>>;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

type Expect<T extends true> = T;

{
  const graph = pipe<number, string>();
  const _failed = graph.fail();
  type _Failed = Expect<Equal<typeof _failed, void>>;
  // @ts-expect-error — причина поступает с ребра, а не из аргумента
  graph.fail('reason');
  // @ts-expect-error — number не входит в string
  graph.end();

  graph.node((n: number) => n).fail();
  graph.then((n) => Promise.resolve(n)).fail();
  graph
    .map((n) => Promise.resolve(n))
    .map((value) => ({ value }))
    .fail();
}

{
  const graph = pipe<void, void>();
  type _Graph = Expect<Equal<typeof graph, Pipe<void, void>>>;
  const node = graph.node((value: void) => value);
  type _Action = Expect<Equal<typeof node, Node<void, void, void>>>;
  node.in();
  node.end();
  graph.to(node);
  const machine = graph.compile();
  type _Definition = Expect<Equal<typeof machine, Machine<void, void>>>;
  const _result = machine.start();
  type _Result = Expect<Equal<typeof _result, Promise<void>>>;
}

{
  const graph = pipe<unknown, unknown>();
  const source = graph.then((value) => value);
  type _WideActionConnectors = Expect<
    Equal<keyof typeof source, 'branchBy' | keyof Source<unknown, unknown>>
  >;
  const _wideSource: Source<unknown, unknown> = source;
  source.end();
  graph.node((): object => ({})).end();
}

type LabeledThenable = Thenable & { label: string };
type Thenable = { then(resolve: (value: number) => void): void };

{
  const graph = pipe<LabeledThenable, LabeledThenable>();
  graph.end();
  const _machine = graph.compile();
  type _AsyncStart = Expect<
    Equal<typeof _machine.start, (input: LabeledThenable) => Promise<number>>
  >;

  const _node = graph.node((input: LabeledThenable) => input);
  type _AsyncNode = Expect<
    Equal<typeof _node, Node<LabeledThenable, number, LabeledThenable>>
  >;
}

{
  const graph = pipe<number, Promise<number> | string>();
  graph.map((n) => Promise.resolve(n)).end();
  const _result = graph.compile().start(7);
  type _Result = Expect<Equal<typeof _result, Promise<number | string>>>;
}

{
  const graph = pipe<number, { then: 7 }>();
  graph.map((): { then: 7 } => ({ then: 7 })).end();
  const _result = graph.compile().start(7);
  type _Result = Expect<Equal<typeof _result, Promise<{ then: 7 }>>>;
}

{
  const wide = pipe<string, string>();
  const narrow = pipe<'ok', string>();
  const wideNode = wide.node((value: string) => value);
  const narrowNode = wide.node((value: 'ok'): string => value);
  const _acceptsNarrow: typeof narrowNode = wideNode;
  // @ts-expect-error — узкий вход узла не принимает произвольную строку
  const _acceptsWide: typeof wideNode = narrowNode;
  // @ts-expect-error — string не входит в 'ok'
  wide.to(narrowNode);
  // @ts-expect-error — преобразования передаются через map
  wide.to(wideNode, (value: string) => value);
  // @ts-expect-error — преобразования передаются через map
  wide.end((value: string) => value);
  wide.then(
    (value) => value,
    // @ts-expect-error — преобразования передаются через map
    (value: string) => value,
  );
  narrow.to(wideNode);

  const _broadMachine = wide.compile();
  const narrowMachine = narrow.compile();
  // @ts-expect-error — узкий start не принимает произвольную строку
  const _broadStart: Pick<typeof broadMachine, 'start'> = narrowMachine;
}
