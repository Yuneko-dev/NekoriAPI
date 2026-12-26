import { readRateLimits } from '../schema/rate-limits';
import { OperationCancelledError } from '../sdk/cancellation';
import type { RateLimitRule } from '../sdk/plugin-types';

type Rule = ReturnType<typeof readRateLimits>[number];

function permitCost(result: unknown, permits: number): number {
  if (
    typeof result === 'number' &&
    Number.isSafeInteger(result) &&
    result >= 0 &&
    result <= permits
  )
    return result;
  if (result instanceof Promise) void result.catch(() => undefined);
  throw new Error(
    'Rate limit match must synchronously return a safe integer from 0 to permits',
  );
}

/** One FIFO and at most one wakeup per rule. Only dispatch starts count. */
function createWindow({ permits, periodMs, intervalMs }: Rule) {
  const starts: { expires: number; cost: number }[] = [];
  const waiting = new Map<() => void, number>();
  let available = permits;
  let lastStart = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function drain() {
    timer = undefined;
    for (const [dispatch, cost] of waiting) {
      const now = performance.now();
      while (starts.length && starts[0].expires <= now) {
        available += starts.shift()!.cost;
      }
      // A heavy request may need several earlier starts to expire.
      let ready = lastStart + intervalMs;
      let missing = cost - available;
      for (const start of starts) {
        if (missing <= 0) break;
        missing -= start.cost;
        ready = Math.max(ready, start.expires);
      }
      const wait = ready - now;
      if (wait > 0) {
        timer = setTimeout(drain, Math.ceil(wait));
        return;
      }
      available -= cost;
      starts.push({ expires: now + periodMs, cost });
      lastStart = now;
      dispatch();
      waiting.delete(dispatch);
    }
  }

  return (start: () => Promise<Response>, signal: AbortSignal, cost: number) =>
    new Promise<Response>((resolve, reject) => {
      const abort = () => {
        const head = waiting.keys().next().value === dispatch;
        waiting.delete(dispatch);
        if (head && timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
          // Let unload abort every queued operation before admitting a lighter head.
          if (waiting.size) {
            void Promise.resolve().then(() => {
              if (timer === undefined) drain();
            });
          }
        }
        reject(new OperationCancelledError(signal.reason));
      };
      const dispatch = () => {
        signal.removeEventListener('abort', abort);
        try {
          resolve(start());
        } catch (error) {
          reject(error);
        }
      };
      if (signal.aborted) return abort();
      waiting.set(dispatch, cost);
      signal.addEventListener('abort', abort, { once: true });
      if (waiting.size === 1) drain();
    });
}

/** Installed inside the operation scope so even queued requests have a linked abort signal. */
export function rateLimitedFetch(
  fetcher: typeof fetch,
  rules: readonly RateLimitRule[],
): typeof fetch {
  const windows = readRateLimits(rules).map(rule => ({
    match: rule.match,
    permits: rule.permits,
    enqueue: createWindow(rule),
  }));
  if (!windows.length) return fetcher;
  return function (this: unknown, input, init) {
    const target = input instanceof Request ? input : String(input);
    for (const { match, permits, enqueue } of windows) {
      const cost = match
        ? permitCost(
            match(new URL(typeof target === 'string' ? target : target.url)),
            permits,
          )
        : 1;
      if (!cost) continue;
      // Capture mutable inputs at invocation, before another operation can reuse them.
      // Chromium filters some explicit headers. Keep those for Electron's host transport
      // alongside generated headers (e.g. a multipart boundary).
      const headers = new Headers(
        init?.headers ??
          (target instanceof Request ? target.headers : undefined),
      );
      const request = new Request(
        target,
        Object.create(init ?? null, { headers: { value: headers } }),
      );
      request.headers.forEach((value, name) => headers.set(name, value));
      const signal = request.signal;
      return enqueue(
        () => Reflect.apply(fetcher, this, [request, { headers, signal }]),
        signal,
        cost,
      );
    }
    return Reflect.apply(fetcher, this, [input, init]);
  };
}
