import type { StandardSchemaV1 } from '@standard-schema/spec';

export type ActionOptions<In, R> =
  | {
      readonly in: StandardSchemaV1 | UserCheck<In>;
      readonly out?: undefined;
      readonly retryOut?: undefined;
    }
  | {
      readonly in?: StandardSchemaV1 | undefined | UserCheck<In>;
      readonly out: OutCheck<R>;
      readonly retryOut?: number | undefined;
    };

export interface ActionSource<Src, Out>
  extends Branch<Src, Out>, Source<Src, Out> {
  map: <R>(fn: (value: Src) => R) => ActionSource<R, Out>;
}

export interface Branching {
  readonly arms: readonly {
    readonly edge: Edge;
    readonly literal: string;
    readonly predicates: readonly Operation[];
  }[];
  readonly fallback: 'exhaustive' | Edge;
  readonly mappers: readonly Operation[];
  readonly path: string;
  readonly segments: readonly string[];
}

export type CheckResult<D> =
  | { readonly diagnostics: D; readonly success: false }
  | { readonly success: true };

export interface CompiledGraph {
  readonly entry: Edge;
  readonly steps: readonly {
    readonly action: Operation;
    readonly checks: RegisteredChecks;
    readonly continuation: Branching | Edge;
    readonly invalidOut: Edge | undefined;
  }[];
}

export interface Edge {
  readonly mappers: readonly Operation[];
  readonly target: 'fail' | 'final' | number;
}

export interface Machine<In, Out> {
  start: (input: In) => Promise<Awaited<Out>>;
}

export interface Node<In, Src, Out> extends ActionSource<Src, Out> {
  readonly in: (value: In) => void;
}

export type Operation = (value: never) => unknown;

export interface Pipe<In, Out> extends Source<In, Out> {
  compile: () => Machine<In, Out>;
  node: {
    <P, R, Options extends FunctionOptions<NoInfer<P>, R>>(
      action: (value: P) => R,
      options: Options,
    ): InvalidOut<P, Options['out'], Out> & Node<P, Awaited<R>, Out>;
    <R, S extends StandardSchemaV1, C>(
      action: ((value: NoInfer<StandardSchemaV1.InferInput<S>>) => R) &
        CompatibleOutput<R, NoInfer<C>>,
      options: {
        in: S;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): InvalidOut<StandardSchemaV1.InferInput<S>, C, Out> &
      Node<StandardSchemaV1.InferInput<S>, CheckedOutput<R, C>, Out>;
    <P, R, C>(
      action: ((value: P) => R) & CompatibleOutput<R, NoInfer<C>>,
      options: {
        in?: undefined | UserCheck<NoInfer<P>>;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): InvalidOut<P, C, Out> & Node<P, CheckedOutput<R, C>, Out>;
    <R, S extends StandardSchemaV1>(
      action: (value: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
      options: { in: S; out?: undefined; retryOut?: undefined },
    ): Node<StandardSchemaV1.InferInput<S>, Awaited<R>, Out>;
    <P, R>(
      action: (value: P) => R,
      options?: undefined,
    ): Node<P, Awaited<R>, Out>;
    // Последняя перегрузка ставит диагностику несовместимого выхода на действие.
    <P, R, Options extends ActionOptions<NoInfer<P>, NoInfer<R>>>(
      action: ((value: CheckedInput<P, NoInfer<Options>>) => R) &
        CompatibleOutput<R, NoInfer<Options['out']>>,
      options: Options,
    ): InvalidOut<CheckedInput<P, Options>, Options['out'], Out> &
      Node<CheckedInput<P, Options>, CheckedOutput<R, Options['out']>, Out>;
  };
}

export type RegisteredCheck =
  | { readonly check: UserCheck<unknown>; readonly format: 'function' }
  | { readonly format: 'standard'; readonly schema: StandardSchemaV1 };

export type RegisteredChecks = {
  readonly in: RegisteredCheck | undefined;
  readonly out: RegisteredCheck | undefined;
  readonly retryOut: number;
};

export interface Source<Src, Out> {
  end: End<Src, Out, void>;
  fail: () => void;
  map: <R>(fn: (value: Src) => R) => Source<R, Out>;
  then: {
    <R, Options extends FunctionOptions<NoInfer<Src>, R>>(
      action: (value: Src) => R,
      options: Options,
    ): ActionSource<Awaited<R>, Out> & InvalidOut<Src, Options['out'], Out>;
    <R, S extends StandardSchemaV1, C>(
      action: ((value: NoInfer<StandardSchemaV1.InferInput<S>>) => R) &
        CompatibleOutput<R, NoInfer<C>>,
      options: CompatibleInput<Src, StandardSchemaV1.InferInput<S>> & {
        in: S;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): ActionSource<CheckedOutput<R, C>, Out> &
      InvalidOut<StandardSchemaV1.InferInput<S>, C, Out>;
    <R, C>(
      action: ((value: Src) => R) & CompatibleOutput<R, NoInfer<C>>,
      options: {
        in?: undefined | UserCheck<NoInfer<Src>>;
        out: C & OutCheck<R>;
        retryOut?: number | undefined;
      },
    ): ActionSource<CheckedOutput<R, C>, Out> & InvalidOut<Src, C, Out>;
    <R, S extends StandardSchemaV1>(
      action: (value: NoInfer<StandardSchemaV1.InferInput<S>>) => R,
      options: CompatibleInput<Src, StandardSchemaV1.InferInput<S>> & {
        in: S;
        out?: undefined;
        retryOut?: undefined;
      },
    ): ActionSource<Awaited<R>, Out>;
    <R>(
      action: (value: Src) => R,
      options?: undefined,
    ): ActionSource<Awaited<R>, Out>;
    <R, Options extends ActionOptions<NoInfer<Src>, NoInfer<R>>>(
      action: ((value: CheckedInput<Src, NoInfer<Options>>) => R) &
        CompatibleOutput<R, NoInfer<Options['out']>>,
      options: CompatibleInput<Src, CheckedInput<Src, Options>> & Options,
    ): ActionSource<CheckedOutput<R, Options['out']>, Out> &
      InvalidOut<CheckedInput<Src, Options>, Options['out'], Out>;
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

type CheckedInput<DefaultIn, Options> = Options extends {
  readonly in: infer Schema extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferInput<Schema>
  : DefaultIn;

type CheckedOutput<R, Check> = Check extends StandardSchemaV1
  ? StandardSchemaV1.InferInput<Check>
  : Awaited<R>;

type CompatibleInput<Src, Input> = [Src] extends [Input] ? unknown : never;

type CompatibleOutput<R, Check> = Check extends StandardSchemaV1
  ? [Awaited<R>] extends [StandardSchemaV1.InferInput<Check>]
    ? unknown
    : (value: never) => never
  : unknown;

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

type FailureDiagnostics<Result> = Result extends { success: true }
  ? never
  : Result extends { diagnostics: infer D }
    ? D
    : never;

type FunctionOptions<In, R> =
  | {
      readonly in: UserCheck<In>;
      readonly out?: undefined;
      readonly retryOut?: undefined;
    }
  | {
      readonly in?: undefined | UserCheck<In>;
      readonly out: UserCheck<Awaited<R>>;
      readonly retryOut?: number | undefined;
    };

type Guard<T> = (value: T) => boolean;

type Guarded<T, Out, Next> = Arm<T, Out, Next> & {
  andWhen: (fn: Guard<T>) => Guarded<T, Out, Next>;
};

type InvalidOut<In, Check, Out> = [Check] extends [undefined]
  ? unknown
  : {
      invalidOut: () => Source<
        { diagnostics: OutDiagnostics<Check>; input: In },
        Out
      >;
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

type OutCheck<R> = StandardSchemaV1 | UserCheck<Awaited<R>>;

type OutDiagnostics<C> = C extends StandardSchemaV1
  ? StandardSchemaV1.FailureResult['issues']
  : C extends (value: never) => infer Result
    ? FailureDiagnostics<Result>
    : never;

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

type UserCheck<Value> = ((value: Value) => CheckResult<unknown>) & {
  readonly '~standard'?: undefined;
};
