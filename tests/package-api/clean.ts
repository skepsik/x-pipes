import type { ActionOptions, CheckResult } from 'x-pipes';
import { PipeValidationError, pipe } from 'x-pipes';

const check = (n: number): CheckResult<string> =>
  n ? { success: true } : { success: false, diagnostics: 'empty' };
const options = {
  out: check,
  in: undefined,
  retryOut: undefined,
} satisfies ActionOptions<string, number>;
const g = pipe<string, number>();
const step = g.then((x) => x.length, { ...options, retryOut: 1 });
step
  .invalidOut()
  .map((value) => value.diagnostics.length)
  .end();
step.end();
const withoutOut = g.node((x: string) => x.length);
withoutOut.end();
// @ts-expect-error без out коннектор недоступен
withoutOut.invalidOut();
const error = new PipeValidationError('in', null);
const cause: unknown = error.cause;
const boundary: 'in' | 'out' = error.boundary;
const result: Promise<number> = g.compile().start('clean');

const plain = pipe<string, number>();
const node = plain.node<string, number>((x) => x.length, undefined);
plain.then((x) => x, undefined).to(node);
node.end();
