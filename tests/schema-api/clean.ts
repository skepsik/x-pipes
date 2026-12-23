import {
  pipe,
  PipeValidationError,
  type ActionOptions,
  type CheckResult,
} from 'x-pipes';
const check = (v: number): CheckResult<string> =>
  v ? { success: true } : { success: false, diagnostics: 'empty' };
const options = { out: check, retryOut: undefined } satisfies ActionOptions<
  string,
  number
>;
const g = pipe<string, number>();
const step = g.then((x) => x.length, options);
step
  .invalidOut()
  .map((v) => v.diagnostics.length)
  .end();
step.end();
const error = new PipeValidationError('in', null);
// @ts-expect-error internal helper
import type { OutDiagnostics } from 'x-pipes';
