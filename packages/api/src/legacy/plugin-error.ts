import { hasChallengeTitle } from '../sdk/source-text';

export enum PluginError {
  Captcha = 'Captcha error, please open in webview',
  Cloudflare = 'Cloudflare is blocking requests. Try again later.',
  RateLimited = 'Too many requests (429). Please try again later.',
  NotFound = 'Content not found (404), it may have been removed from this source.',
  NovelNotFound = 'Novel not found (404), it may have been removed from this source.',
  ChapterNotFound = 'Chapter not found (404), it may have been removed from this source.',
  AuthRequired = 'Authentication required. Please log in via WebView.',
  EmptyContent = 'No readable content was found.',
  InvalidResponse = 'Invalid response from source.',
  NetworkError = 'Could not reach site, please try to open in webview.',
}

type PluginErrorCode = `${PluginError}`;

type PluginErrorOptions = {
  status?: number;
  message?: string;
  url?: string;
};

type PluginErrorInstance = Error & {
  code: PluginErrorCode;
  status?: number;
  url?: string;
};

type CheckResponseOptions = {
  search?: boolean;
  notFoundCode?: PluginErrorCode;
  message?: string;
};

const PLUGIN_ERROR_CODES: readonly string[] = Object.values(PluginError);

const STATUS_TO_CODE: Record<number, PluginErrorCode> = {
  401: PluginError.AuthRequired,
  403: PluginError.Cloudflare,
  404: PluginError.NotFound,
  429: PluginError.RateLimited,
  503: PluginError.Cloudflare,
};

function getHostnameBase(url: string): string {
  const match = url.match(/^https?:\/\/([^/?#]+)/i);
  const host = (match ? match[1] : '').toLowerCase().replace(/^www\./, '');
  if (!host) {
    return '';
  }
  const parts = host.split('.');
  if (parts.length > 1) {
    parts.pop();
  }
  return parts.join('.');
}

export function createPluginError(
  code: PluginErrorCode,
  options?: PluginErrorOptions,
): PluginErrorInstance {
  const message = options?.message || code;
  const error = new Error(message) as PluginErrorInstance;
  error.name = 'PluginError';
  error.code = code;
  if (options?.status !== undefined) {
    error.status = options.status;
  } else if (code === PluginError.RateLimited) error.status = 429;
  if (options?.url) {
    error.url = options.url;
  }
  return error;
}

export function httpError(
  status: number,
  message?: string,
  url?: string,
): PluginErrorInstance {
  const code = STATUS_TO_CODE[status] ?? PluginError.NetworkError;
  const fallbackMessage =
    code === PluginError.NetworkError && status
      ? `Could not reach site (${status}), please try to open in webview.`
      : code;
  return createPluginError(code, {
    status,
    message: message || fallbackMessage,
    url,
  });
}

export function checkResponse(
  response: Response,
  options?: CheckResponseOptions,
): Response {
  if (response.ok || (options?.search && response.status === 404)) {
    return response;
  }
  if (response.status === 404 && options?.notFoundCode) {
    throw createPluginError(options.notFoundCode, {
      status: response.status,
      message: options.message,
      url: response.url || undefined,
    });
  }
  throw httpError(response.status, options?.message, response.url || undefined);
}

export function isChallengeHtml(
  html: string,
  requestUrl?: string,
  responseUrl?: string,
): boolean {
  if (requestUrl && responseUrl) {
    const reqHost = getHostnameBase(requestUrl);
    const resHost = getHostnameBase(responseUrl);
    if (reqHost && resHost && reqHost !== resHost) {
      return true;
    }
  }
  return hasChallengeTitle(html);
}

export function assertNoChallenge(
  html: string,
  requestUrl?: string,
  responseUrl?: string,
  message?: string,
): void {
  if (isChallengeHtml(html, requestUrl, responseUrl)) {
    throw createPluginError(PluginError.Captcha, {
      status: 403,
      message,
      url: responseUrl || requestUrl,
    });
  }
}

export function isPluginError(error: unknown): error is PluginErrorInstance {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as Partial<PluginErrorInstance>).code;
  return typeof code === 'string' && PLUGIN_ERROR_CODES.indexOf(code) !== -1;
}
