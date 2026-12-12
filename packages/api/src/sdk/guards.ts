import { assertPageNumber } from '../schema/content';
import type { Operation } from './context-types';
import type { Awaitable } from './input-types';
import type { SourcePlugin } from './plugin-types';
import { runWithSignal } from './signal';

/** Distinguish a malformed returned schema from an unavailable filter provider. */
export class FilterSchemaError extends Error {}

export function guardMethod<Input, Output>(
  method: (input: Input) => Awaitable<Output>,
  signalOf: (input: Input) => AbortSignal,
): (this: SourcePlugin, input: Input) => Promise<Output> {
  return function (this: SourcePlugin, input: Input) {
    return runWithSignal(signalOf(input), () => method.call(this, input));
  };
}

export function guardPageMethod<
  Input extends Operation<{ page: number }>,
  Output,
>(
  method: (input: Input) => Awaitable<Output>,
  validateResult?: (page: number, result: Output) => void,
): (this: SourcePlugin, input: Input) => Promise<Output> {
  return guardMethod(
    async function (this: SourcePlugin, input: Input) {
      const page = input.page;
      assertPageNumber(page);
      const result = await method.call(this, input);
      validateResult?.(page, result);
      return result;
    },
    input => input.ctx.signal,
  );
}
