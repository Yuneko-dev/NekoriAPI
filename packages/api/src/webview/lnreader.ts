import { isChallengeHtml } from '../react-native/plugin-error';
import {
  duration,
  httpOrigin,
  isNavigationChangedError,
  pause,
  webViewHttpStatus,
  webViewSignal,
} from './page';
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
interface RawSnapshot {
  url: string;
  html: string;
  title: string;
  navStatus: number;
  [key: string]: string | number;
}

const SNAPSHOT_RETRY_MS = 100;
const CHALLENGE_TIMEOUT_MS = 180000;
const CHALLENGE_POLL_MS = 250;
const SNAPSHOT_SCRIPT =
  'const nav = typeof performance !== "undefined" ? performance.getEntriesByType?.("navigation")?.[0] : undefined;' +
  'const rawStatus = typeof nav?.responseStatus === "number" ? nav.responseStatus : -1;' +
  'return {url:location.href,html:document.documentElement?.outerHTML || "",title:document.title,navStatus:Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : -1};';

function tryHttpOrigin(value: string): string | undefined {
  try {
    return httpOrigin(value);
  } catch {
    return undefined;
  }
}

function sameOrigin(url: string, site: string): string {
  const origin = httpOrigin(url);
  const siteOrigin = tryHttpOrigin(site);
  if (!siteOrigin || origin !== siteOrigin)
    throw new Error('fetchViaWebview: cross-origin URL is not allowed');
  return origin;
}

async function sleepBounded(
  ms: number,
  deadline: number,
  signal?: AbortSignal,
): Promise<void> {
  const remaining = deadline - Date.now();
  if (remaining <= 0)
    throw new WebViewError('WEBVIEW_TIMEOUT', 'WebView task timed out');
  if (ms >= remaining) {
    await pause(remaining, signal);
    throw new WebViewError('WEBVIEW_TIMEOUT', 'WebView task timed out');
  }
  await pause(ms, signal);
}

async function snapshot(
  page: WebViewPage,
  ok: boolean,
  deadline: number,
  signal?: AbortSignal,
): Promise<{ response: LNReaderWebViewResponse; status: number }> {
  for (;;) {
    try {
      const raw = await page.evaluate<RawSnapshot>(SNAPSHOT_SCRIPT);
      const navStatus =
        typeof raw.navStatus === 'number' &&
        Number.isInteger(raw.navStatus) &&
        raw.navStatus >= 100 &&
        raw.navStatus <= 599
          ? raw.navStatus
          : -1;
      const status =
        navStatus >= 100 ? navStatus : webViewHttpStatus(page) ?? 0;
      return {
        response: {
          ok: ok && status < 400,
          url: raw.url,
          html: raw.html,
          title: raw.title,
        },
        status,
      };
    } catch (error) {
      if (!isNavigationChangedError(error)) throw error;
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new WebViewError('WEBVIEW_TIMEOUT', 'WebView task timed out');
      await pause(Math.min(SNAPSHOT_RETRY_MS, Math.max(1, remaining)), signal);
    }
  }
}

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
    const allowedOrigin = sameOrigin(url, site);
    const timeout = duration(options.timeoutMs ?? 15000, 'timeoutMs');
    const settle = duration(options.settleMs ?? 300, 'settleMs');
    const read = () =>
      api.run(
        { timeout, userAgent: options.userAgent, allowedOrigin },
        async page => {
          const started = Date.now();
          const deadline = started + timeout;
          const signal = webViewSignal(page);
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
          if (settle) await sleepBounded(settle, deadline, signal);
          const { response, status } = await snapshot(
            page,
            ok,
            deadline,
            signal,
          );
          sameOrigin(response.url, allowedOrigin);
          if (
            !options.waitForSelector &&
            status >= 400 &&
            !isChallengeHtml(response.html)
          )
            throw new Error('fetchViaWebview: HTTP ' + status);
          return response;
        },
      );
    const result = await read();
    if (!isChallengeHtml(result.html)) return result;
    // Like LNReader, verification has its own budget; each hidden read still gets timeoutMs.
    try {
      await api.run(
        {
          timeout: CHALLENGE_TIMEOUT_MS,
          userAgent: options.userAgent,
          allowedOrigin,
        },
        async page => {
          const deadline = Date.now() + CHALLENGE_TIMEOUT_MS;
          const signal = webViewSignal(page);
          await page.load(result.url || url);
          await page.show();
          for (;;) {
            const { response: current } = await snapshot(
              page,
              true,
              deadline,
              signal,
            );
            sameOrigin(current.url, allowedOrigin);
            if (
              current.html.trim().length > 0 &&
              !isChallengeHtml(current.html)
            )
              break;
            await sleepBounded(CHALLENGE_POLL_MS, deadline, signal);
          }
          await page.hide();
        },
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = String((error as Error).message ?? '');
      if (
        code === 'WEBVIEW_USER_CANCELLED' ||
        code === 'WEBVIEW_ACTIVITY_DESTROYED' ||
        code === 'WEBVIEW_TIMEOUT' ||
        code === 'WEBVIEW_NO_ACTIVITY' ||
        message.includes('WEBVIEW_NO_ACTIVITY') ||
        message.includes('WEBVIEW_ACTIVITY_DESTROYED')
      )
        return { ...result, ok: false };
      throw error;
    }
    const retried = await read(); // One retry only, never a loop of automatic challenge prompts.
    return isChallengeHtml(retried.html) ? { ...retried, ok: false } : retried;
  };
}
