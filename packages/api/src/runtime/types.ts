import type { CoreIdentity, PluginStorage } from '../sdk';

/** Historical plugins are deliberately structural: getters and receiver binding survive. */
export type LegacyPlugin = Record<string, any>;
export interface StorageBindings {
  hydrate(id: string, key: string): void | Promise<void>;
  module(key: string): { storage: PluginStorage; [name: string]: unknown };
  flush(key: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
  get?(key: string, storageKey: string): unknown;
  set?(key: string, storageKey: string, value: unknown): void | Promise<void>;
  setWebStorage?(
    key: string,
    local: Record<string, string>,
    session: Record<string, string>,
  ): void | Promise<void>;
}
export interface HostBindings {
  storage?: StorageBindings;
  modules?: Record<string, unknown>;
  fetch?: typeof fetch;
  getUserAgent?: () => string;
  core?: CoreIdentity;
  warn?: (message: string) => void;
}
export interface LoadOptions {
  language?: string;
  languageDirectory?: string;
}
export interface RuntimeEntry {
  id: string;
  key: string;
  raw: LegacyPlugin;
  facade: LegacyPlugin;
  adapter: import('./source-runtime').SourceRuntime;
  legacy: boolean;
}
export type RuntimeBindings = HostBindings & { storage: StorageBindings };
