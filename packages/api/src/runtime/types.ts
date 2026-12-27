import type { CryptoBindings } from '../legacy/noble-wrapper';
import type { CompiledHostPermissions } from '../schema/host-permissions';
import type { Change, CoreIdentity, JsonValue, PluginStorage } from '../sdk';
import type { createLNReaderWebViewFetch } from '../webview/lnreader';
import type { WebViewAPI, WebViewBackend } from '../webview/types';
import type { CookieCapabilityBindings, CookieFacade } from './cookie-policy';

export interface RuntimeCallOptions {
  readonly signal?: AbortSignal;
  readonly sessionId?: string;
}
export interface StorageCommitReceipt {
  readonly commitId: string;
  readonly changes: readonly Change<JsonValue>[];
  readonly hostState?: JsonValue;
}
export interface StorageCommitPreview {
  readonly changes: readonly Change<JsonValue>[];
  readonly hostState?: JsonValue;
  readonly depth: number;
}
export interface ModuleCapabilities {
  readonly enforceHostPermissions?: boolean;
  readonly fetch: typeof fetch;
  readonly isLNReader?: () => boolean;
  createCompatibilityModules(crypto: CryptoBindings): Record<string, unknown>;
  createCookies(bindings: CookieCapabilityBindings): CookieFacade;
  assertActive(): void;
  getRequestPolicy(): {
    readonly version: 1;
    readonly rules: CompiledHostPermissions;
  };
}
export type ModuleFactory = (
  capabilities: ModuleCapabilities,
) => Record<string, unknown>;
export interface DeliveryReport {
  readonly event: 'ready' | 'setting.change' | 'storage.change';
  readonly delivered: number;
  readonly failed: number;
  readonly status: 'delivered' | 'failed' | 'closed';
}

/** Historical plugins are deliberately structural: getters and receiver binding survive. */
export type LegacyPlugin = Record<string, any>;
export interface StorageBindings {
  hydrate(id: string, key: string): void | Promise<void>;
  module(
    key: string,
    options?: { depth?: number; isLNReader?: () => boolean },
  ): { storage: PluginStorage; [name: string]: unknown };
  flush(
    key: string,
    beforeCommit?: (preview: StorageCommitPreview) => void,
  ): StorageCommitReceipt | null | Promise<StorageCommitReceipt | null>;
  remove(key: string): void | Promise<void>;
  getHostState?(key: string): JsonValue | undefined;
  stageHostState?(
    key: string,
    value: JsonValue,
    owner: string,
    depth?: number,
  ): void;
  discardHostState?(key: string, owner: string): void;
  get?(key: string, storageKey: string): unknown;
  set?(key: string, storageKey: string, value: unknown): void | Promise<void>;
  setWebStorage?(
    key: string,
    local: Record<string, string>,
    session: Record<string, string>,
  ): void | Promise<void>;
}
export interface HostBindings {
  webview?: WebViewBackend;
  /** Refuse authored legacy bundles before adaptation (e.g. a V3 developer client). */
  readonly v3Only?: boolean;
  storage?: StorageBindings;
  modules?: Record<string, unknown> | ModuleFactory;
  /** Mark only a fully buffered transport (e.g. RN XHR), never a headers-first Fetch implementation. */
  fetch?: typeof fetch & { readonly responseBodyBuffered?: boolean };
  getUserAgent?: () => string;
  core?: CoreIdentity;
  warn?: (message: string) => void;
  isPrivateSettingKey?: (key: string) => boolean;
  onDeliveryReport?: (report: DeliveryReport) => void;
  capabilities?: {
    readonly documentStartJavaScript?: boolean;
    /** Optional API/origin checks, off by default. Does not sandbox general networking. */
    readonly enforceHostPermissions?: boolean;
  };
  limits?: {
    readonly drainTimeoutMs?: number;
    readonly deliveryTimeoutMs?: number;
    readonly deliveryBatches?: number;
    readonly deliveryDepth?: number;
  };
}
export interface LoadOptions {
  language?: string;
  languageDirectory?: string;
  artifactId?: string;
}
export type RuntimeBindings = HostBindings & {
  webviewApi?: WebViewAPI;
  fetchViaWebview?: ReturnType<typeof createLNReaderWebViewFetch>;
  storage: StorageBindings;
  isLNReader?: () => boolean;
};
