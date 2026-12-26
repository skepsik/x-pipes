import type { StandardSchemaV1 } from '@standard-schema/spec';

import { types } from 'node:util';

import type { RegisteredCheck, RegisteredChecks } from './types.js';

import { PipeValidationError } from './errors.js';

export function readChecks(options: unknown): RegisteredChecks {
  if (options === undefined) return { in: undefined, out: undefined };
  if (!isObject(options)) throw new TypeError('Expected action options');

  const { in: input, out: output } = options;
  if (input === undefined && output === undefined)
    throw new TypeError('Expected at least one action check');

  return {
    in: input === undefined ? undefined : readCheck(input),
    out: output === undefined ? undefined : readCheck(output),
  };
}

export function validateValue(
  check: RegisteredCheck,
  boundary: 'in' | 'out',
  value: unknown,
  registerFailure: (reason: unknown) => void,
) {
  if (check.format === 'standard') {
    const result = check.schema['~standard'].validate(value);
    assertSynchronous(result, registerFailure);
    const issues = result.issues;
    if (issues !== undefined) throw new PipeValidationError(boundary, issues);
    return;
  }

  if (check.format === 'function') {
    const { check: checkValue } = check;
    const result = checkValue(value);
    assertSynchronous(result, registerFailure);
    if (result.success === false)
      throw new PipeValidationError(boundary, result.diagnostics);
    return;
  }
  assertNever(check);
}

function assertNever(_check: never): never {
  throw new Error('Unknown action check format');
}

function assertSynchronous<T>(
  result: T,
  registerFailure: (reason: unknown) => void,
): asserts result is Exclude<T, Promise<unknown>> {
  if (!types.isPromise(result)) return;
  const reason = new TypeError(
    'Action checks must return a synchronous verdict',
  );
  registerFailure(reason);
  try {
    void Promise.prototype.then.call(result, undefined, () => {});
  } catch {
    // Сбой подписки не заменяет уже зарегистрированный отказ.
  }
  throw reason;
}

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return (
    value !== null && (typeof value === 'object' || typeof value === 'function')
  );
}

function readCheck(value: unknown): RegisteredCheck {
  if (isObject(value)) {
    const standard = value['~standard'];
    if (standard !== undefined) {
      if (
        !isObject(standard) ||
        standard.version !== 1 ||
        typeof standard.vendor !== 'string' ||
        typeof standard.validate !== 'function'
      )
        throw new TypeError('Invalid Standard Schema V1 check');
      return {
        format: 'standard',
        schema: value as unknown as StandardSchemaV1,
      };
    }
    if (typeof value === 'function')
      return {
        check: value,
        format: 'function',
      };
  }
  throw new TypeError('Expected an action check');
}
