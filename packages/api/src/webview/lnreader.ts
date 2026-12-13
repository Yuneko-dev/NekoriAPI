import { isChallengeHtml } from '../react-native/plugin-error';
import { duration, httpUrl, webViewHttpStatus } from './page';
import { type WebViewAPI, WebViewError, type WebViewPage } from './types';

export interface LNReaderWebViewOptions {
  waitForSelector?: string;
  timeoutMs?: number;
  settleMs?: number;
  userAgent?: string;
}
export interface LNReaderWebViewResponse {
  ok: boolean;
  url: string;
  html: string;
  title: string;
}
function sameOrigin(url: string, site: string) {
  httpUrl(url);
  if (new URL(url).origin !== new URL(site).origin)
    throw new Error('fetchViaWebview: cross-origin URL is not allowed');
}
const snapshot = (page: WebViewPage, ok: boolean) =>
  page.evaluate<LNReaderWebViewResponse & Record<string, string | boolean>>(
    'return {ok:args.ok,url:location.href,html:document.documentElement?.outerHTML || "",title:document.title};',
    { ok },
  );

/** LNReader DOM-fetch contract, deliberately not an HTTP Response. */
export function createLNReaderWebViewFetch(
  api: WebViewAPI,
  getSite: () => string,
) {
  return async (
    url: string,
    options: LNReaderWebViewOptions = {},
  ): Promise<LNReaderWebViewResponse> => {
    const site = getSite();
    if (!site)
      throw new Error('fetchViaWebview: plugin site is not configured');
    sameOrigin(url, site);
    const timeout = duration(options.timeoutMs ?? 15000, 'timeoutMs');
    const settle = duration(options.settleMs ?? 300, 'settleMs');
    const read = () =>
      api.run({ timeout, userAgent: options.userAgent }, async page => {
        const started = Date.now();
        await page.load(url, { waitUntil: 'load' });
        let ok = true;
        if (options.waitForSelector) {
          try {
            await page.waitFor(
              'return [...document.querySelectorAll(args.selector)].some(el => (el.textContent || "").trim().length > 0);',
              { selector: options.waitForSelector },
              {
                timeout: Math.max(
                  0,
                  timeout - (Date.now() - started) - settle - 250,
                ),
              },
            );
          } catch (error) {
            if (
              !(error instanceof WebViewError) ||
              error.code !== 'WEBVIEW_TIMEOUT'
            )
              throw error;
            ok = false;
          }
        }
        if (settle)
          await page.evaluate(
            'await new Promise(resolve => setTimeout(resolve,args.ms));return null;',
            { ms: settle },
          );
        const result = await snapshot(page, ok);
        sameOrigin(result.url, site);
        const status = webViewHttpStatus(page) ?? 0;
        if (
          !options.waitForSelector &&
          status >= 400 &&
          !isChallengeHtml(result.html)
        )
          throw new Error('fetchViaWebview: HTTP ' + status);
        return result;
      });
    const result = await read();
    if (!isChallengeHtml(result.html)) return result;
    // Like LNReader, verification has its own budget; each hidden read still gets timeoutMs.
    try {
      await api.run(
        { timeout: 180000, userAgent: options.userAgent },
        async page => {
          await page.load(result.url || url);
          await page.show();
          for (;;) {
            const current = await snapshot(page, true);
            sameOrigin(current.url, site);
            if (!isChallengeHtml(current.html)) break;
            await page.evaluate(
              'await new Promise(resolve=>setTimeout(resolve,250));return null;',
            );
          }
          await page.hide();
        },
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        code === 'WEBVIEW_USER_CANCELLED' ||
        code === 'WEBVIEW_TIMEOUT' ||
        String((error as Error).message).includes('WEBVIEW_NO_ACTIVITY')
      )
        return result;
      throw error;
    }
    return read(); // One retry only, never a loop of automatic challenge prompts.
  };
}
