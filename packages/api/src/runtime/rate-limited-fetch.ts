import { readRateLimits } from '../schema/rate-limits';
import { OperationCancelledError } from '../sdk/cancellation';
import type { RateLimitRule } from '../sdk/plugin-types';

type Rule = ReturnType<typeof readRateLimits>[number];

/** One FIFO and at most one wakeup per rule. Only dispatch starts count. */
function createWindow({ permits, periodMs, intervalMs }: Rule) {
  const starts: number[] = [];
  const waiting = new Set<() => void>();
  let lastStart = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function drain() {
    timer = undefined;
    for (const dispatch of waiting) {
      const now = performance.now();
      while (starts.length && starts[0] + periodMs <= now) starts.shift();
      const windowStart = starts.length >= permits ? starts[0] + periodMs : now;
      const wait = Math.max(windowStart, lastStart + intervalMs) - now;
      if (wait > 0) {
        timer = setTimeout(drain, Math.ceil(wait));
        return;
      }
      starts.push(now);
      lastStart = now;
      dispatch();
      waiting.delete(dispatch);
    }
  }

  return (start: () => Promise<Response>, signal: AbortSignal) =>
    new Promise<Response>((resolve, reject) => {
      const abort = () => {
        waiting.delete(dispatch);
        if (!waiting.size && timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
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
      waiting.add(dispatch);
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
    enqueue: createWindow(rule),
  }));
  if (!windows.length) return fetcher;
  return function (this: unknown, input, init) {
    const target = input instanceof Request ? input : String(input);
    for (const { match, enqueue } of windows) {
      if (match) {
        const result: unknown = match(
          new URL(typeof target === 'string' ? target : target.url),
        );
        if (typeof result !== 'boolean') {
          if (result instanceof Promise) void result.catch(() => undefined);
          throw new Error(
            'Rate limit match must return a boolean synchronously',
          );
        }
        if (!result) continue;
      }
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
      );
    }
    return Reflect.apply(fetcher, this, [input, init]);
  };
}
