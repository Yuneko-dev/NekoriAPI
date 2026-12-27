import { isChallengeHtml } from '../legacy/plugin-error';
import { hiddenOrigin } from './api';
import { createWebViewQueue } from './lnreader-queue';
import {
  duration,
  isNavigationChangedError,
  parseHttpUrl,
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

const SNAPSHOT =
  'return {url:location.href,html:document.documentElement?.outerHTML || "",title:document.title,navStatus:globalThis.performance?.getEntriesByType?.("navigation")?.[0]?.responseStatus ?? 0};';

// The verification window may temporarily leave the site. Only the original
// origin can signal completion, and a normal Turnstile widget is not a check.
const VERIFICATION_STATE = String.raw`
  const title = document.title.trim().toLowerCase();
  return {
    url: location.href,
    ready: document.readyState === "complete",
    challenge: ["just a moment...", "one moment...", "un instant...", "bot verification"].includes(title)
      || /\bcloudflare\b/i.test(title)
      || !!document.querySelector("#challenge-form, #challenge-stage, #challenge-running, #cf-challenge-running")
  };`;

function sameOriginUrl(url: string, site: string) {
  let target: URL;
  let origin: string;
  try {
    target = parseHttpUrl(url);
    origin = parseHttpUrl(site).origin;
  } catch {
    throw new Error('fetchViaWebview: invalid URL');
  }
  if (target.origin !== origin)
    throw new Error('fetchViaWebview: cross-origin URL is not allowed');
  return target;
}

async function snapshot(page: WebViewPage) {
  const signal = webViewSignal(page);
  for (;;) {
    try {
      return await page.evaluate<{
        url: string;
        html: string;
        title: string;
        navStatus: number;
      }>(SNAPSHOT);
    } catch (error) {
      if (!isNavigationChangedError(error)) throw error;
      await pause(100, signal);
    }
  }
}

async function verify(api: WebViewAPI, url: string, userAgent?: string) {
  const origin = new URL(url).origin;
  try {
    return await api.run({ timeout: 300_000, userAgent }, async page => {
      await page.load(url);
      await page.show();
      const signal = webViewSignal(page);
      for (;;) {
        try {
          const state = await page.evaluate<{
            url: string;
            ready: boolean;
            challenge: boolean;
          }>(VERIFICATION_STATE);
          if (
            state.ready &&
            !state.challenge &&
            new URL(state.url).origin === origin
          ) {
            await page.hide();
            return true;
          }
        } catch (error) {
          if (!isNavigationChangedError(error)) throw error;
        }
        await pause(1000, signal);
      }
    });
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    if (
      /WEBVIEW_(USER_CANCELLED|ACTIVITY_DESTROYED|TIMEOUT|NO_ACTIVITY)/.test(
        [code, message].join(' '),
      )
    )
      return false;
    throw error;
  }
}

/** A DOM read, not an HTTP Response. With a selector only document content determines ok. */
export function createLNReaderWebViewFetch(
  api: WebViewAPI,
  getSite: () => string,
  queue = createWebViewQueue(),
) {
  return async (
    url: string,
    options: LNReaderWebViewOptions = {},
  ): Promise<LNReaderWebViewResponse> => {
    const site = getSite();
    if (!site)
      throw new Error('fetchViaWebview: plugin site is not configured');
    const { href: target, origin } = sameOriginUrl(url, site);
    const timeout = duration(options.timeoutMs ?? 15000, 'timeoutMs');
    const settle = duration(Math.max(0, options.settleMs ?? 300), 'settleMs');
    const selector = options.waitForSelector;
    const settings = {
      timeout,
      userAgent: options.userAgent,
      [hiddenOrigin]: origin,
    };
    const read = () =>
      queue.read(timeout, () =>
        api.run(settings, async page => {
          await page.load(target, { waitUntil: 'load' });
          let ok = true;
          if (selector) {
            try {
              await page.waitFor(
                'return [...document.querySelectorAll(args.selector)].some(el => (el.textContent || "").trim().length > 0);',
                { selector },
                { timeout: Math.max(1000, timeout - 500), interval: 250 },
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
          if (ok && settle) await pause(settle, webViewSignal(page));
          const raw = await snapshot(page);
          const finalUrl = sameOriginUrl(raw.url || target, origin).href;
          const status =
            Number.isInteger(raw.navStatus) &&
            raw.navStatus >= 100 &&
            raw.navStatus <= 599
              ? raw.navStatus
              : webViewHttpStatus(page) ?? 0;
          if (
            !selector &&
            status >= 400 &&
            !([403, 429, 503].includes(status) && isChallengeHtml(raw.html))
          )
            throw new Error('fetchViaWebview: HTTP ' + status);
          return { ok, url: finalUrl, html: raw.html, title: raw.title };
        }),
      );
    const result = await read();
    if (!isChallengeHtml(result.html)) return result;
    if (
      !(await queue.verify(origin, () =>
        verify(api, result.url, options.userAgent),
      ))
    )
      return result;
    const retried = await read();
    if (isChallengeHtml(retried.html)) queue.decline(origin);
    return retried;
  };
}
