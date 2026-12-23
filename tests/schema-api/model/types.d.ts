import type { StandardSchemaV1 } from './standard.js';
export type CheckResult<D> =
  | { readonly success: true }
  | { readonly success: false; readonly diagnostics: D };

type CheckFn<Value, D> = (value: Value) => CheckResult<D>;
type UserCheck<Value, D> = CheckFn<Value, D> & {
  readonly '~standard'?: undefined;
};
type InCheck<In> = StandardSchemaV1 | UserCheck<In, unknown>;
type OutCheck<R> = StandardSchemaV1 | UserCheck<Awaited<R>, unknown>;

export type ActionOptions<In, R> =
  | {
      readonly in: InCheck<In>;
      readonly out?: undefined;
      readonly retryOut?: undefined;
    }
  | {
      readonly in?: InCheck<In> | undefined;
      readonly out: OutCheck<R>;
      readonly retryOut?: number | undefined;
    };

type ActionInput<DefaultIn, Options> = Options extends {
  readonly in: infer S extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferInput<S>
  : DefaultIn;

type ActionOutput<R, Options> = Options extends {
  readonly out: infer S extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferInput<S>
  : Awaited<R>;

type FailureDiagnostics<Result> = Result extends { success: true }
  ? never
  : Result extends { diagnostics: infer D }
    ? D
    : never;

type OutDiagnostics<C> = C extends StandardSchemaV1
  ? StandardSchemaV1.FailureResult['issues']
  : C extends (value: never) => infer Result
    ? FailureDiagnostics<Result>
    : never;
type Compatible<R, C> = C extends StandardSchemaV1
  ? [Awaited<R>] extends [StandardSchemaV1.InferInput<C>]
    ? unknown
    : (value: never) => never
  : unknown;
type Invalid<I, C, O> = [C] extends [undefined]
  ? {}
  : {
      invalidOut: () => Source<{ input: I; diagnostics: OutDiagnostics<C> }, O>;
    };
type Output<R, C> = ActionOutput<R, { out: C }>;
export interface ActionSource<Src, Out>
  extends Branch<Src, Out>, Source<Src, Out> {
  map: <R>(fn: (value: Src) => R) => ActionSource<R, Out>;
}

export interface Machine<In, Out> {
  start: (input: In) => Promise<Awaited<Out>>;
}

export interface Node<In, Src, Out> extends ActionSource<Src, Out> {
  readonly in: (value: In) => void;
}

export interface Pipe<In, Out> extends Source<In, Out> {
  compile: () => Machine<In, Out>;
  node: {
    <R, S extends StandardSchemaV1, C>(
      action: ((x: NoInfer<StandardSchemaV1.InferInput<S>>) => R) &
        Compatible<R, NoInfer<C>>,
      options: { in: S; out: C & OutCheck<R>; retryOut?: number | undefined },
    ): Node<StandardSchemaV1.InferInput<S>, Output<R, C>, Out> &
      Invalid<StandardSchemaV1.InferInput<S>, C, Out>;
    <P, R, C>(
      action: ((x: P) => R) & Compatible<R, NoInfer<C>>,
      options: {
        in?: UserCheck<NoInfer<P>, unknown> | undefined;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): Node<P, Output<R, C>, Out> & Invalid<P, C, Out>;
    <R, S extends StandardSchemaV1>(
      action: (x: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
      options: { in: S; out?: undefined; retryOut?: undefined },
    ): Node<StandardSchemaV1.InferInput<S>, Awaited<R>, Out>;
    <P, R>(
      action: (x: P) => R,
      options: {
        in: UserCheck<NoInfer<P>, unknown>;
        out?: undefined;
        retryOut?: undefined;
      },
    ): Node<P, Awaited<R>, Out>;
    <P, R>(
      action: (value: P) => R,
      options?: undefined,
    ): Node<P, Awaited<R>, Out>;
    // При несовместимом возврате последняя перегрузка указывает на действие.
    <P, R, Opt extends ActionOptions<NoInfer<P>, NoInfer<R>>>(
      action: ((x: ActionInput<P, NoInfer<Opt>>) => R) &
        Compatible<R, NoInfer<Opt['out']>>,
      options: Opt,
    ): Node<ActionInput<P, Opt>, ActionOutput<R, Opt>, Out> &
      Invalid<ActionInput<P, Opt>, Opt['out'], Out>;
  };
}

export interface Source<Src, Out> {
  end: End<Src, Out, void>;
  fail: () => void;
  map: <R>(fn: (value: Src) => R) => Source<R, Out>;
  then: {
    <R, S extends StandardSchemaV1, C>(
      action: ((x: NoInfer<StandardSchemaV1.InferInput<S>>) => R) &
        Compatible<R, NoInfer<C>>,
      options: {
        in: S;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      } & ([Src] extends [StandardSchemaV1.InferInput<S>] ? unknown : never),
    ): ActionSource<Output<R, C>, Out> &
      Invalid<StandardSchemaV1.InferInput<S>, C, Out>;
    <R, C>(
      action: ((x: Src) => R) & Compatible<R, NoInfer<C>>,
      options: {
        in?: UserCheck<NoInfer<Src>, unknown> | undefined;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): ActionSource<Output<R, C>, Out> & Invalid<Src, C, Out>;
    <R, S extends StandardSchemaV1>(
      action: (x: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
      options: { in: S; out?: undefined; retryOut?: undefined } & ([
        Src,
      ] extends [StandardSchemaV1.InferInput<S>]
        ? unknown
        : never),
    ): ActionSource<Awaited<R>, Out>;
    <R>(
      action: (x: Src) => R,
      options: {
        in: UserCheck<NoInfer<Src>, unknown>;
        out?: undefined;
        retryOut?: undefined;
      },
    ): ActionSource<Awaited<R>, Out>;
    <R>(
      action: (value: Src) => R,
      options?: undefined,
    ): ActionSource<Awaited<R>, Out>;
    <R, Opt extends ActionOptions<NoInfer<Src>, NoInfer<R>>>(
      action: ((x: ActionInput<Src, NoInfer<Opt>>) => R) &
        Compatible<R, NoInfer<Opt['out']>>,
      options: Opt & ([Src] extends [ActionInput<Src, Opt>] ? unknown : never),
    ): ActionSource<ActionOutput<R, Opt>, Out> &
      Invalid<ActionInput<Src, Opt>, Opt['out'], Out>;
  };
  to: <S, R>(target: Node<Src, S, R>) => void;
}

type Arm<T, Out, Next> = {
  end: End<T, Out, Next>;
  fail: () => Next;
  map: <R>(fn: (value: T) => R) => Arm<R, Out, Next>;
  to: <S, O>(target: Node<T, S, O>) => Next;
};

type Branch<T, Out> = {
  branchBy: <P extends string>(
    ...args: [path: P] &
      ([Single<P>] extends [never]
        ? never
        : [Leaf<T, P>] extends [never]
          ? never
          : unknown)
  ) => Cases<T, Out, P>;
};

type CaseArm<T, Out, P extends string, Used, V> = Arm<
  NarrowAt<T, P, V>,
  Out,
  NextCase<T, Out, P, Used | V>
> &
  More<T, Out, P, Used | V, V>;

type Cases<T, Out, P extends string, Used = never> = {
  case: <V extends Exclude<Leaf<T, P>, Used>>(
    ...args: ([SelectedLiteral<Leaf<T, P>, V>] extends [never]
      ? never
      : unknown) &
      [value: V]
  ) => CaseArm<T, Out, P, Used, SelectedLiteral<Leaf<T, P>, V>>;
};
type End<Src, Out, Next> = [Src] extends [Out]
  ? () => Next
  : {
      readonly actual: Src;
      readonly error: 'Source output is incompatible with graph output';
      readonly expected: Out;
    };

type Exhaustive<Missing> = [Missing] extends [never]
  ? () => void
  : {
      readonly error: 'Non-exhaustive branching';
      readonly missing: Missing;
    };

type Guard<T> = (value: T) => boolean;

type Guarded<T, Out, Next> = Arm<T, Out, Next> & {
  andWhen: (fn: Guard<T>) => Guarded<T, Out, Next>;
};

type IsLiteral<T> = T extends string
  ? // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- литеральность ключа, не тип объекта
    {} extends Record<T, unknown>
    ? false
    : true
  : false;

// После удаления индексных сигнатур keyof оставляет общие именованные ключи.
type KnownKeys<T> = keyof {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- литеральность ключа, не тип объекта
  [K in keyof T as {} extends Record<K, unknown> ? never : K]: T[K];
};

type Leaf<T, P extends string> = [T] extends [object]
  ? P extends `${infer K}.${infer Rest}`
    ? K extends ''
      ? never
      : K extends keyof T & KnownKeys<T>
        ? Leaf<T[K], Rest>
        : never
    : P extends ''
      ? never
      : P extends keyof T & KnownKeys<T>
        ? false extends IsLiteral<T[P]>
          ? never
          : T[P]
        : never
  : never;

type More<T, Out, P extends string, Used, V> = {
  when: (
    fn: Guard<NarrowAt<T, P, V>>,
  ) => Guarded<
    NarrowAt<T, P, V>,
    Out,
    More<T, Out, P, Used, V> & NextCase<T, Out, P, Used>
  >;
};

type NarrowAt<T, P extends string, V> = T extends unknown
  ? P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
      ? [NarrowAt<T[K], Rest, V>] extends [never]
        ? never
        : T & { [F in K]: NarrowAt<T[F], Rest, V> }
      : never
    : P extends keyof T
      ? V extends T[P]
        ? T & { [F in P]: V }
        : never
      : never
  : never;

type NextCase<T, Out, P extends string, Used> = Cases<T, Out, P, Used> & {
  exhaustive: Exhaustive<Exclude<Leaf<T, P>, Used>>;
  otherwise: () => Arm<T, Out, void>;
};

// Учитываем литерал дискриминатора, даже при более узком типе аргумента.
type SelectedLiteral<Kind, Arg> = [Arg] extends [never]
  ? never
  : Single<
      Kind extends unknown ? ([Arg] extends [Kind] ? Kind : never) : never
    >;

type Single<T, All = T> = T extends unknown
  ? [All] extends [T]
    ? T
    : never
  : never;
