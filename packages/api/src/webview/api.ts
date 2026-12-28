import { createPage, duration, owned } from './page';
import { webViewBootstrap } from './scripts';
import { type WebViewAPI, type WebViewBackend, WebViewError } from './types';

// Internal option set only by the hidden DOM fetch adapter.
export const hiddenOrigin = Symbol('hiddenOrigin');
let sequence = 0;
export interface WebViewScope {
  readonly pluginId: string;
  getPluginName(): string;
  readonly signal: AbortSignal;
  assertActive(): void;
  requireUrl?(url: string): void;
  getUserAgent?(): string;
}
/** One facade per loaded generation. Cleanup is independent of authored callback settlement. */
export function createWebViewAPI(
  backend: WebViewBackend | undefined,
  scope: WebViewScope,
): WebViewAPI {
  return Object.freeze({
    async run(options, callback) {
      scope.assertActive();
      if (!backend)
        throw new WebViewError(
          'WEBVIEW_UNAVAILABLE',
          'This host does not provide plugin WebView',
        );
      const timeout = duration(options.timeout ?? 30000, 'timeout');
      const navigationOrigin = (options as { [hiddenOrigin]?: string })[
        hiddenOrigin
      ];
      const controller = new AbortController();
      let closed = false;
      let expired = false;
      const id = 'webview:' + Date.now().toString(36) + ':' + ++sequence;
      const parents = new Set([
        scope.signal,
        ...(options.signal ? [options.signal] : []),
      ]);
      const abort = () => controller.abort();
      for (const parent of parents) {
        if (parent.aborted) abort();
        else parent.addEventListener('abort', abort, { once: true });
      }
      const timer = setTimeout(() => {
        expired = true;
        abort();
      }, timeout);
      if (timeout === 0) {
        expired = true;
        abort();
      }
      const assertActive = () => {
        scope.assertActive();
        if (closed)
          throw new WebViewError('WEBVIEW_CLOSED', 'WebView task has ended');
      };
      let remoteError: WebViewError | undefined;
      const unsubscribe = backend.onClosed?.(id, (code, message) => {
        remoteError = new WebViewError(code, message);
        abort();
      });
      let opening: Promise<void> | undefined;
      try {
        if (controller.signal.aborted)
          throw new WebViewError(
            'WEBVIEW_ABORTED',
            'WebView task was cancelled',
          );
        opening = backend.open(id, {
          pluginId: scope.pluginId,
          pluginName: scope.getPluginName(),
          interactive: navigationOrigin === undefined,
          bootstrap: webViewBootstrap(),
          userAgent: options.userAgent ?? scope.getUserAgent?.(),
          ...(navigationOrigin ? { navigationOrigin } : {}),
        });
        void opening.then(
          () => {
            if (closed) void backend.close(id).catch(() => {});
          },
          () => {},
        );
        await owned(opening, controller.signal);
        const page = createPage(
          backend,
          id,
          controller.signal,
          assertActive,
          scope.requireUrl ?? (() => {}),
        );
        const operation = Promise.resolve().then(() => {
          assertActive();
          return callback(page);
        });
        return await owned(operation, controller.signal);
      } catch (error) {
        if (remoteError) throw remoteError;
        if (expired)
          throw new WebViewError('WEBVIEW_TIMEOUT', 'WebView task timed out');
        throw error;
      } finally {
        closed = true;
        unsubscribe?.();
        controller.abort();
        clearTimeout(timer);
        for (const parent of parents)
          parent.removeEventListener('abort', abort);
        await backend.close(id);
      }
    },
  } satisfies WebViewAPI);
}
