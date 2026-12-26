import { CancelReason } from './enums';
import type { Awaitable, JsonValue, Values } from './input-types';
/** Local synchronous API over hydrated state; persistence/flush belongs to the core. */
export interface StoredValue {
  readonly created: Date;
  readonly expires?: Date;
  readonly value: JsonValue;
}
export interface PluginStorage {
  get(key: string, raw: true): StoredValue | undefined;
  get(key: string, raw?: false): JsonValue | undefined;
  get(key: string, raw: boolean): JsonValue | StoredValue | undefined;
  /** Absolute expiry, not TTL duration. Top-level null/undefined DELETE, like V2. */
  set(key: string, value: JsonValue | undefined, expires?: Date | number): void;
  delete(key: string): void;
  getAllKeys(): string[];
  clearAll(): void;
}
export interface ImageRequestInit {
  method?: string;
  headers?: Record<string, string> | Headers;
  body?: string;
  [key: string]:
    | string
    | Record<string, string>
    | Headers
    | FormData
    | undefined;
}
export interface CoreIdentity {
  readonly version: string;
  readonly reactNativeVersion: string;
  readonly hermesVersion: string;
  readonly sdkFingerprint: string; // Dependencies, patches, vendored modules.
}
export interface OperationLifetime {
  readonly signal: AbortSignal;
}
export interface Context extends OperationLifetime {
  readonly core: CoreIdentity;
  readonly baseUrl: string; // V3 address pinned from successful load until replacement or restart.
  readonly settings: Values; // Effective immutable snapshot, not a live getter.
  /** Host fetch with operation cancellation and this loaded source's rate limits. */
  readonly fetch: typeof fetch;
  readonly storage: PluginStorage;
}
export interface SettingsDefinitionContext extends OperationLifetime {
  readonly defaultBaseUrl: string;
  readonly savedSettings: Values; // Overrides only; defaults have NOT been resolved.
  readonly fetch: typeof fetch;
  readonly storage: PluginStorage;
}
export interface ResolveBaseUrlInput extends OperationLifetime {
  readonly defaultUrl: string;
  readonly settings: Values;
}
export type Operation<T> = Readonly<T> & { readonly ctx: Context };
export interface OperationScope extends OperationLifetime {
  /** First cancellation wins; cancellation errors expose only enum-safe classification. */
  cancel(reason?: CancelReason): void;
  run<T>(operation: () => Awaitable<T>): Promise<T>; // One invocation only.
  bindContext(context: Omit<Context, 'signal'>): Context;
  bindSettingsContext(
    context: Omit<SettingsDefinitionContext, 'signal'>,
  ): SettingsDefinitionContext;
  dispose(): void;
}
