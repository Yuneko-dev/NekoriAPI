import { WebViewError } from './types';

// As in LNReader, verification must never occupy the hidden reader's queue.
export function createWebViewQueue() {
  let hidden = Promise.resolve();
  let visible = Promise.resolve();
  const pending = new Map<string, Promise<boolean>>();
  const declinedUntil = new Map<string, number>();

  function decline(origin: string) {
    declinedUntil.set(origin, Date.now() + 300_000);
  }

  function read<T>(timeout: number, run: () => Promise<T>): Promise<T> {
    // Queued requests expire independently. run() gets a fresh budget on activation.
    return new Promise((resolve, reject) => {
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        reject(
          new WebViewError(
            'WEBVIEW_TIMEOUT',
            'fetchViaWebview: timed out waiting for page',
          ),
        );
      }, timeout);
      hidden = hidden.then(async () => {
        clearTimeout(timer);
        if (expired) return;
        try {
          resolve(await run());
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  function verify(
    origin: string,
    show: () => Promise<boolean>,
  ): Promise<boolean> {
    const existing = pending.get(origin);
    // If the owner unloaded, another live source can present its own prompt.
    if (existing)
      return existing.catch(error => {
        if (error?.code === 'WEBVIEW_ABORTED') return verify(origin, show);
        throw error;
      });
    if ((declinedUntil.get(origin) ?? 0) > Date.now())
      return Promise.resolve(false);
    declinedUntil.delete(origin);
    const result = visible
      .then(show)
      .then(passed => {
        if (!passed) decline(origin);
        return passed;
      })
      .finally(() => pending.delete(origin));
    pending.set(origin, result);
    visible = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  return { read, verify, decline };
}
