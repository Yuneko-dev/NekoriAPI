import { OperationCancelledError } from './cancellation';
export function assertTimerDuration(ms: number): void {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > 2_147_483_647)
    throw new Error(
      'Duration must be an integer in 0..2147483647 milliseconds',
    );
}

/** A real host task; detached calls follow signal abort, not successful scope closure. */
export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    assertTimerDuration(ms);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (aborted: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (aborted) reject(new OperationCancelledError(signal.reason));
      else resolve();
    };
    const onAbort = () => finish(true);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    else timer = setTimeout(() => finish(signal.aborted), ms);
  });
}

export function yieldToHost(signal: AbortSignal): Promise<void> {
  return delay(0, signal); // RN setImmediate may be a microtask; do not substitute it.
}
