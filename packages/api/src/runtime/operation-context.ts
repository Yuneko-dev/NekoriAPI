import {
  cloneJsonValue,
  type Context,
  createOperationScope,
  type OperationSource,
  resolveValues,
  type SettingNode,
  snapshotValues,
  validateSettings,
} from '../sdk';
import type {
  PreparedSession,
  SettingsSnapshot,
  SettingsState,
} from './settings-state';
import type { RuntimeBindings, RuntimeCallOptions } from './types';
export { V3_SETTINGS_KEY } from './settings-state';

export interface OperationOptions extends RuntimeCallOptions {
  readonly state: SettingsState;
  readonly snapshot: SettingsSnapshot;
  readonly declaredPermissions?: readonly string[];
  /** V3 resolves once during load; settings remain fresh for each call. */
  readonly resolvedBaseUrl?: string;
  readonly depth?: number;
  readonly timeoutMs?: number;
  readonly deliverySchema?: readonly SettingNode[];
  assertActive(): void;
  setting?(value: PreparedSession): void;
  context?(ctx: Context, schema: readonly SettingNode[]): void;
}
const identities = new WeakMap<Context, string>();
const contextChecks = new WeakMap<Context, () => void>();
export function contextIdentity(ctx: Context): string {
  return identities.get(ctx) ?? 'unbound';
}
export function assertContextCurrent(ctx: Context) {
  contextChecks.get(ctx)?.();
}

/** Ordinary fetch is cancellation-bound, not restricted by cookie/reader host permissions. */
export async function runOperation<T>(
  plugin: OperationSource,
  key: string,
  bindings: RuntimeBindings,
  operation: (ctx: Context, schema: readonly SettingNode[]) => T | Promise<T>,
  legacy: boolean,
  options: OperationOptions,
): Promise<T> {
  const scope = createOperationScope({
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  });
  const active = () => {
    options.assertActive();
    if (scope.signal.aborted) throw new Error('Source operation was cancelled');
  };
  try {
    return await scope.run(async () => {
      active();
      const storage = bindings.storage.module(key, {
        depth: options.depth,
      }).storage;
      const fetcher = bindings.fetch ?? globalThis.fetch;
      if (!fetcher) throw new Error('Host must supply standard fetch');
      const definition = scope.bindSettingsContext({
        defaultBaseUrl: plugin.baseUrl,
        savedSettings: options.state.saved(options.snapshot),
        fetch: fetcher,
        storage,
      });
      const schema =
        options.deliverySchema ??
        (cloneJsonValue(
          (await plugin.getSettings?.(definition)) ?? [],
        ) as unknown as readonly SettingNode[]);
      validateSettings(schema);
      active();
      options.state.rememberSchema(schema, options.snapshot);
      let settings = options.state.values(schema, options.snapshot);
      if (legacy) {
        const saved: Record<string, unknown> = Object.create(null);
        for (const leaf of flattenSettings(schema)) {
          const value = storage.get(leaf.key);
          if (value !== undefined)
            Object.defineProperty(saved, leaf.key, { value, enumerable: true });
        }
        settings = resolveValues(schema, saved);
      }
      const baseUrl =
        options.resolvedBaseUrl ??
        (await plugin.resolveBaseUrl?.({
          defaultUrl: plugin.baseUrl,
          settings,
          signal: scope.signal,
        })) ??
        plugin.baseUrl;
      active();
      if (!legacy) {
        const url = new URL(baseUrl);
        if (
          !['https:', 'http:'].includes(url.protocol) ||
          url.username ||
          url.password
        )
          throw new Error(
            'resolveBaseUrl must return a credential-free HTTP(S) URL',
          );
      }
      const ctx = scope.bindContext({
        core: bindings.core ?? {
          version: '3',
          reactNativeVersion: 'unbound',
          hermesVersion: 'unbound',
          sdkFingerprint: '@nekori/api',
        },
        baseUrl,
        settings: snapshotValues(settings),
        fetch: fetcher,
        storage,
      });
      identities.set(ctx, options.snapshot.cacheKey);
      contextChecks.set(ctx, () => {
        active();
        options.state.assertCurrent(options.snapshot);
      });
      options.context?.(ctx, schema);
      const result = await operation(ctx, schema);
      active();
      return result;
    });
  } finally {
    scope.dispose();
  }
}
export function flattenSettings(nodes: readonly any[]): any[] {
  const result: any[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.type === 'group')
      for (const child of flattenSettings(node.children)) result.push(child);
    else if (node.type !== 'separator') result.push(node);
  }
  return result;
}
