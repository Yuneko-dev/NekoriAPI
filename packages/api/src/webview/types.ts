import type { JsonValue } from '../sdk/input-types';

export type WebViewWaitUntil = 'domcontentloaded' | 'load';
export interface WebViewRunOptions {
  readonly signal?: AbortSignal;
  readonly timeout?: number;
  readonly userAgent?: string;
}
export interface WebViewWaitOptions {
  readonly timeout?: number;
  readonly interval?: number;
}
export interface WebViewPage {
  load(
    url: string,
    options?: {
      headers?: Record<string, string>;
      waitUntil?: WebViewWaitUntil;
    },
  ): Promise<void>;
  loadHtml(
    html: string,
    options: { baseURL: string; waitUntil?: WebViewWaitUntil },
  ): Promise<void>;
  evaluate<T extends JsonValue = JsonValue>(
    script: string,
    args?: JsonValue,
  ): Promise<T>;
  waitFor(
    script: string,
    args?: JsonValue,
    options?: WebViewWaitOptions,
  ): Promise<void>;
  show(): Promise<void>;
  hide(): Promise<void>;
  addInitScript(script: string, args?: JsonValue): Promise<void>;
}
export interface WebViewAPI {
  run<T>(
    options: WebViewRunOptions,
    callback: (page: WebViewPage) => T | Promise<T>,
  ): Promise<T>;
}
export type WebViewCommand =
  | {
      kind: 'load';
      url: string;
      headers: Record<string, string>;
      waitUntil: WebViewWaitUntil;
    }
  | {
      kind: 'loadHtml';
      html: string;
      baseURL: string;
      waitUntil: WebViewWaitUntil;
    }
  | { kind: 'evaluate'; requestId: string; script: string }
  | { kind: 'addInitScript'; script: string }
  | { kind: 'show' | 'hide' };
/** Platform-only capability. Native hosts never parse plugin source formats. */
export interface WebViewBackend {
  open(
    id: string,
    options: {
      pluginId: string;
      pluginName: string;
      /** False only for internal LNReader DOM reads, which must not become user tabs. */
      interactive: boolean;
      bootstrap: string;
      userAgent?: string;
      navigationOrigin?: string;
    },
  ): Promise<void>;
  command(id: string, command: WebViewCommand): Promise<string | null>;
  close(id: string): Promise<void>;
  onClosed?(
    id: string,
    listener: (code: string, message: string) => void,
  ): () => void;
}
export class WebViewError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'WebViewError';
  }
}
