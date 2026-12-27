import { OperationCancelledError } from './cancellation';
import type { Awaitable } from './input-types';
/** Logical result guard, NOT handler termination or a receipt that its finally has run. */
export function runWithSignal<T>(
  signal: AbortSignal,
  operation: () => Awaitable<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (publish: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      publish();
    };
    const onAbort = () =>
      finish(() => reject(new OperationCancelledError(signal.reason)));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    let result: Awaitable<T>;
    try {
      result = operation();
    } catch (error) {
      finish(() =>
        reject(
          signal.aborted ? new OperationCancelledError(signal.reason) : error,
        ),
      );
      return;
    }
    // Both branches stay attached after logical cancellation, including late rejection.
    void Promise.resolve(result).then(
      value => {
        if (signal.aborted) onAbort();
        else finish(() => resolve(value));
      },
      error =>
        finish(() =>
          reject(
            signal.aborted ? new OperationCancelledError(signal.reason) : error,
          ),
        ),
    );
  });
}

/** Override only signal: preserve the original Request/body, inherited init fields and accessor receivers. */
export function requestInitWithSignal(
  init: RequestInit | undefined,
  signal: AbortSignal,
): RequestInit {
  const original = init ?? {};
  return new Proxy<RequestInit>(
    {},
    {
      get(_target, key) {
        return key === 'signal' ? signal : Reflect.get(original, key, original);
      },
    },
  );
}
