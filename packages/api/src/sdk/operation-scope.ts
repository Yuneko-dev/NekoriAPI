import { snapshotValues } from '../schema/values';
import { OperationCancelledError } from './cancellation';
import type { OperationScope } from './context-types';
import { assertTimerDuration } from './delay';
import { CancelReason } from './enums';
import { bindOperationStorage } from './operation-storage';
import { runWithSignal } from './signal';
export function createOperationScope(
  options: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  } = {},
): OperationScope {
  if (options.timeoutMs !== undefined) assertTimerDuration(options.timeoutMs);
  const controller = new AbortController();
  const parent = options.signal;
  const requests = new Set<{
    readonly controller: AbortController;
    readonly unlink: () => void;
  }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  let closed = false;

  const cancel = (reason: unknown = CancelReason.Cancelled) => {
    if (!closed && !controller.signal.aborted) controller.abort(reason);
  };
  const onParentAbort = () => cancel(parent?.reason);
  const assertActive = () => {
    if (controller.signal.aborted)
      throw new OperationCancelledError(controller.signal.reason);
    if (closed) throw new OperationCancelledError(CancelReason.ScopeClosed);
  };
  const close = () => {
    if (closed) return;
    closed = true; // Reentrant callbacks must not start more side effects.
    for (const request of requests) {
      if (!request.controller.signal.aborted)
        request.controller.abort(CancelReason.ScopeClosed);
      request.unlink();
    }
    requests.clear();
    if (timer !== undefined) clearTimeout(timer);
    parent?.removeEventListener('abort', onParentAbort);
  };

  const bindFetch = (
    fetcher: typeof fetch,
    receiver: unknown,
  ): typeof fetch => {
    return (input, init) => {
      const pending = (async () => {
        assertActive();
        // Match pinned RN: null/undefined init.signal retain input Request.signal.
        const requestSignal =
          init?.signal ||
          (typeof Request !== 'undefined' && input instanceof Request
            ? input.signal
            : undefined);
        if (requestSignal?.aborted)
          throw new OperationCancelledError(requestSignal.reason);
        const child = new AbortController();
        const links: (() => void)[] = [];
        const request = {
          controller: child,
          unlink() {
            for (const unlink of links.splice(0)) unlink();
          },
        };
        requests.add(request);
        try {
          const sources = new Set([controller.signal]);
          if (requestSignal) sources.add(requestSignal);
          for (const source of sources) {
            const onAbort = () =>
              child.abort(
                source.reason === undefined
                  ? CancelReason.Cancelled
                  : source.reason,
              );
            if (source.aborted) onAbort();
            else {
              source.addEventListener('abort', onAbort, {
                once: true,
              });
              links.push(() => source.removeEventListener('abort', onAbort));
            }
          }
          // Forward the original Request once: another new Request can consume its body.
          // Preserve inherited/non-enumerable options and original accessor receivers.
          // A fresh target also permits overriding a frozen input's own signal safely.
          const originalInit = init ?? {};
          const requestInit = new Proxy<RequestInit>(
            {},
            {
              get(_target, key) {
                return key === 'signal'
                  ? child.signal
                  : Reflect.get(originalInit, key, originalInit);
              },
            },
          );
          // Success retains links through streaming-body use until scope close.
          return await runWithSignal(child.signal, () => {
            assertActive();
            return Reflect.apply(fetcher, receiver, [
              input,
              requestInit,
            ]) as Promise<Response>;
          });
        } catch (error) {
          request.unlink();
          requests.delete(request);
          throw error;
        }
      })();
      // Observe detached owned requests too; callers still get the original rejection.
      void pending.catch(() => undefined);
      return pending;
    };
  };

  if (parent?.aborted) onParentAbort();
  else parent?.addEventListener('abort', onParentAbort, { once: true });
  if (options.timeoutMs !== undefined && !controller.signal.aborted) {
    if (options.timeoutMs === 0) cancel(CancelReason.Timeout);
    else
      timer = setTimeout(() => cancel(CancelReason.Timeout), options.timeoutMs);
  }

  return {
    signal: controller.signal,
    cancel(reason?: CancelReason) {
      cancel(reason);
    },
    async run(operation) {
      if (started) throw new Error('Operation scope can run only once');
      started = true;
      try {
        assertActive();
        const result = await runWithSignal(controller.signal, operation);
        assertActive(); // Select the logical outcome before capability cleanup.
        return result;
      } finally {
        close(); // Not proof the handler settled or its finally/host flush completed.
      }
    },
    bindContext(context) {
      assertActive();
      return Object.freeze({
        core: context.core,
        baseUrl: context.baseUrl,
        settings: snapshotValues(context.settings),
        signal: controller.signal,
        fetch: bindFetch(context.fetch, context),
        storage: bindOperationStorage(context.storage, assertActive),
      });
    },
    bindSettingsContext(context) {
      assertActive();
      return Object.freeze({
        defaultBaseUrl: context.defaultBaseUrl,
        savedSettings: snapshotValues(context.savedSettings),
        signal: controller.signal,
        fetch: bindFetch(context.fetch, context),
        storage: bindOperationStorage(context.storage, assertActive),
      });
    },
    dispose() {
      if (closed) return;
      cancel(CancelReason.ScopeClosed);
      close();
    },
  };
}
