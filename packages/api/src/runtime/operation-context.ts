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
import type { RuntimeBindings } from './types';

export const V3_SETTINGS_KEY = '__nekori_api_v3_settings';

export async function runOperation<T>(
  plugin: OperationSource,
  key: string,
  bindings: RuntimeBindings,
  operation: (ctx: Context, schema: readonly SettingNode[]) => T | Promise<T>,
  legacy = false,
): Promise<T> {
  const scope = createOperationScope();
  try {
    return await scope.run(async () => {
      const storage = bindings.storage.module(key).storage;
      const saved: Record<string, any> = Object.create(null);
      // Authored settings never borrow unrelated plugin storage keys.
      const overrides = legacy ? undefined : storage.get(V3_SETTINGS_KEY);
      if (
        overrides &&
        typeof overrides === 'object' &&
        !Array.isArray(overrides)
      ) {
        for (const [name, value] of Object.entries(overrides)) {
          try {
            const valid = snapshotValues({ [name]: value });
            Object.defineProperty(saved, name, {
              value: valid[name],
              enumerable: true,
            });
          } catch {
            /* Invalid saved overrides fall back to defaults without mutating storage. */
          }
        }
      }
      const fetcher = bindings.fetch ?? globalThis.fetch;
      if (!fetcher)
        throw new Error('This host must bind a standard fetch implementation');
      const definition = scope.bindSettingsContext({
        defaultBaseUrl: plugin.baseUrl,
        savedSettings: snapshotValues(saved),
        fetch: fetcher,
        storage,
      });
      const schema = cloneJsonValue(
        (await plugin.getSettings?.(definition)) ?? [],
      );
      validateSettings(schema);
      if (legacy)
        for (const leaf of flattenSettings(schema)) {
          const value = storage.get(leaf.key);
          if (value !== undefined) saved[leaf.key] = value;
        }
      // Unsupported lifetimes read defaults only; they never borrow persistent entries.
      const persistent = Object.assign(Object.create(null), saved);
      const leaves = flattenSettings(schema);
      for (const leaf of leaves)
        if (leaf.persistence && leaf.persistence !== 'persistent')
          delete persistent[leaf.key];
      const settings = resolveValues(schema, persistent);
      const baseUrl =
        (await plugin.resolveBaseUrl?.({
          defaultUrl: plugin.baseUrl,
          settings,
          signal: scope.signal,
        })) ?? plugin.baseUrl;
      if (!legacy && !['https:', 'http:'].includes(new URL(baseUrl).protocol))
        throw new Error('resolveBaseUrl must return an HTTP(S) URL');
      const ctx = scope.bindContext({
        core: bindings.core ?? {
          version: '3',
          reactNativeVersion: 'unbound',
          hermesVersion: 'unbound',
          sdkFingerprint: '@nekori/api',
        },
        baseUrl,
        settings,
        fetch: fetcher,
        storage,
      });
      return operation(ctx, schema);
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
