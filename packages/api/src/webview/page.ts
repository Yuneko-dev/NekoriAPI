import type { JsonValue } from '../sdk/input-types';
import { webViewEvaluation, webViewInitScript } from './scripts';
import {
  type WebViewBackend,
  type WebViewCommand,
  WebViewError,
  type WebViewPage,
} from './types';

const statuses = new WeakMap<object, number>();
const signals = new WeakMap<object, AbortSignal>();
export const webViewHttpStatus = (page: WebViewPage) => statuses.get(page);
export const webViewSignal = (page: WebViewPage) => signals.get(page);

export function duration(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 2147483647)
    throw new TypeError(
      label + ' must be finite milliseconds between 0 and 2147483647',
    );
  return value;
}
function parseHttpUrl(value: string): URL {
  if (typeof value !== 'string')
    throw new TypeError('WebView requires an HTTP(S) URL without credentials');
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new TypeError('WebView requires an HTTP(S) URL without credentials');
  if (url.port === '0')
    throw new TypeError('WebView origin port must be between 1 and 65535');
  return url;
}
function parseHttpStatus(response: string | null): number {
  if (!response) return 0;
  try {
    const parsed: unknown = JSON.parse(response);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { status?: unknown }).status === 'number' &&
      Number.isInteger((parsed as { status: number }).status) &&
      (parsed as { status: number }).status >= 0
    )
      return (parsed as { status: number }).status;
  } catch {
    /* Non-JSON or malformed load metadata falls back to unknown status. */
  }
  return 0;
}
export function httpUrl(value: string): string {
  parseHttpUrl(value);
  return value; // Validate without rewriting authored paths.
}
export function httpOrigin(value: string): string {
  return parseHttpUrl(value).origin;
}
export function isNavigationChangedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return (
    candidate.code === 'WEBVIEW_NAVIGATION_CHANGED' ||
    String(candidate.message ?? '').includes('WEBVIEW_NAVIGATION_CHANGED')
  );
}
export function aborted(_signal: AbortSignal): WebViewError {
  return new WebViewError('WEBVIEW_ABORTED', 'WebView task was cancelled');
}
export function owned<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => {});
    return Promise.reject(aborted(signal));
  }
  return new Promise((resolve, reject) => {
    const cancel = () => {
      signal.removeEventListener('abort', cancel);
      reject(aborted(signal));
    };
    signal.addEventListener('abort', cancel, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', cancel);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', cancel);
        reject(error);
      },
    );
  });
}
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted(signal));
    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(aborted(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
export function createPage(
  backend: WebViewBackend,
  id: string,
  signal: AbortSignal,
  assertActive: () => void,
  requireUrl: (url: string) => void,
  allowedOrigin?: string,
): WebViewPage {
  let sequence = 0;
  const normalizedAllowedOrigin =
    allowedOrigin === undefined ? undefined : httpOrigin(allowedOrigin);
  const assertAllowedOrigin = (url: string) => {
    if (
      normalizedAllowedOrigin !== undefined &&
      httpOrigin(url) !== normalizedAllowedOrigin
    )
      throw new WebViewError(
        'WEBVIEW_NAVIGATION_BLOCKED',
        'Navigation to disallowed origin blocked',
      );
  };
  const command = async (input: WebViewCommand) => {
    assertActive();
    if (signal.aborted) throw aborted(signal);
    return owned(backend.command(id, input), signal);
  };
  const evaluateWithin = async <T extends JsonValue = JsonValue>(
    script: string,
    args?: JsonValue,
    timeout?: number,
  ): Promise<T> => {
    const requestId = String(++sequence);
    const result = await command({
      kind: 'evaluate',
      requestId,
      script: webViewEvaluation(requestId, script, args, timeout),
    });
    if (typeof result !== 'string')
      throw new WebViewError('WEBVIEW_PROTOCOL', 'Missing WebView result');
    const decoded = JSON.parse(result);
    if (
      decoded.kind !== 'result' ||
      decoded.requestId !== requestId ||
      typeof decoded.ok !== 'boolean'
    )
      throw new WebViewError('WEBVIEW_PROTOCOL', 'Invalid WebView result');
    if (!decoded.ok)
      throw new WebViewError(
        decoded.code === 'WEBVIEW_TIMEOUT'
          ? 'WEBVIEW_TIMEOUT'
          : 'WEBVIEW_SCRIPT',
        String(decoded.error),
      );
    return decoded.value as T;
  };
  const page: WebViewPage = Object.freeze({
    async load(url, options = {}) {
      const validUrl = httpUrl(url);
      assertAllowedOrigin(validUrl);
      requireUrl(validUrl);
      const waitUntil = options.waitUntil ?? 'domcontentloaded';
      if (!['load', 'domcontentloaded'].includes(waitUntil))
        throw new TypeError('Invalid waitUntil');
      statuses.delete(page);
      const response = await command({
        kind: 'load',
        url: validUrl,
        headers: options.headers ?? {},
        waitUntil,
      });
      statuses.set(page, parseHttpStatus(response));
    },
    async loadHtml(html, options) {
      const baseURL = httpUrl(options.baseURL);
      assertAllowedOrigin(baseURL);
      requireUrl(baseURL);
      const waitUntil = options.waitUntil ?? 'domcontentloaded';
      if (!['load', 'domcontentloaded'].includes(waitUntil))
        throw new TypeError('Invalid waitUntil');
      statuses.delete(page);
      await command({
        kind: 'loadHtml',
        html,
        baseURL,
        waitUntil,
      });
    },
    evaluate: evaluateWithin,
    async waitFor(script, args, options = {}) {
      const timeout = duration(options.timeout ?? 30000, 'timeout');
      const interval = duration(options.interval ?? 100, 'interval');
      if (interval === 0)
        throw new TypeError('interval must be greater than zero');
      const deadline = Date.now() + timeout;
      do {
        try {
          if (
            await evaluateWithin(
              script,
              args,
              Math.max(0, deadline - Date.now()),
            )
          )
            return;
        } catch (error) {
          if (!isNavigationChangedError(error)) throw error;
        }
        if (Date.now() >= deadline)
          throw new WebViewError(
            'WEBVIEW_TIMEOUT',
            'WebView condition timed out',
          );
        await pause(
          Math.min(interval, Math.max(1, deadline - Date.now())),
          signal,
        );
      } while (true);
    },
    async show() {
      await command({ kind: 'show' });
    },
    async hide() {
      await command({ kind: 'hide' });
    },
    async addInitScript(script, args) {
      await command({
        kind: 'addInitScript',
        script: webViewInitScript(script, args),
      });
    },
  } satisfies WebViewPage);
  signals.set(page, signal);
  return page;
}
