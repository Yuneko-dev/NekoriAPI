import { adaptLegacy } from '../adapters/legacy-adapter';
import { evaluateExpression, evaluateSource } from './evaluate';
import { createMemoryStorage } from './memory-storage';
import { V3_SETTINGS_KEY } from './operation-context';
import { SourceRuntime } from './source-runtime';
import type {
  HostBindings,
  LoadOptions,
  RuntimeBindings,
  RuntimeEntry,
} from './types';

export { methods } from './methods';
import { loadMetadata, methods } from './methods';

/** Create one isolated evaluator/registry. Default storage persists only for this instance. */
export function init(host: HostBindings = {}) {
  const bindings: RuntimeBindings = {
    ...host,
    storage: host.storage ?? createMemoryStorage(),
  };
  const entries = new Map<string, RuntimeEntry>();
  const contexts = new Set<string>();
  function entry(key: string): RuntimeEntry {
    const loaded = entries.get(key);
    if (!loaded) throw new Error(`Plugin "${key}" is not loaded`);
    return loaded;
  }
  async function flush<T>(
    key: string,
    operation: () => T | Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } finally {
      await bindings.storage.flush(key);
    }
  }
  async function load(
    id: string,
    code: string,
    key = id,
    validateId = true,
    options: LoadOptions = {},
  ) {
    if (contexts.has(key)) await remove(key);
    await bindings.storage.hydrate(id, key);
    contexts.add(key);
    let flushSucceeded = false;
    try {
      try {
        const raw = evaluateSource(code, key, bindings);
        if (validateId && raw.id !== id)
          throw new Error(
            `Plugin id mismatch: expected "${id}", got "${raw.id}"`,
          );
        if (raw.apiVersion !== undefined && raw.apiVersion !== 3)
          throw new Error(
            `Unsupported plugin apiVersion: ${String(raw.apiVersion)}`,
          );
        const legacy = raw.apiVersion !== 3;
        const normalized = legacy ? adaptLegacy(raw, key, bindings) : undefined;
        const adapter = new SourceRuntime(
          normalized?.plugin ?? raw,
          key,
          bindings,
          options,
          normalized?.compatibility,
        );
        const metadata = await adapter.call('metadata', {});
        const facade = legacy ? raw : Object.assign(adapter.facade, metadata);
        entries.set(key, { id, key, raw, facade, adapter, legacy });
        return facade;
      } finally {
        await bindings.storage.flush(key);
        flushSucceeded = true;
      }
    } catch (error) {
      // Failed commits retain their context so unload/reload can retry finalization.
      if (flushSucceeded) {
        entries.delete(key);
        await bindings.storage.remove(key);
        contexts.delete(key);
      }
      throw error;
    }
  }
  function get(key: string) {
    return entry(key).facade;
  }
  async function evaluate(key: string, expression: string) {
    return flush(key, () => evaluateExpression(entry(key).facade, expression));
  }
  async function resolveUrl(
    key: string,
    path: string,
    isNovel?: boolean,
  ): Promise<string> {
    return flush(key, async () => {
      if (!entries.has(key)) return path;
      const value = entry(key);
      try {
        return (
          (await value.adapter.call('resolveUrl', { path, isNovel })) as {
            url: string;
          }
        ).url;
      } catch (error) {
        if (value.legacy) return path;
        throw error;
      }
    });
  }
  async function remove(key: string) {
    if (!contexts.has(key)) return;
    await bindings.storage.flush(key);
    await bindings.storage.remove(key);
    entries.delete(key);
    contexts.delete(key);
  }
  async function call(method: string, args: any): Promise<unknown> {
    if (!methods.includes(method))
      throw new Error(`Unsupported runtime method: ${method}`);
    if (!args || typeof args !== 'object' || typeof args.id !== 'string')
      throw new Error('Plugin call requires id');
    const key = args.key ?? args.id,
      operation = method.slice('plugin.'.length);
    switch (operation) {
      case 'load': {
        await load(args.id, args.code, key, args.validateId ?? true, {
          language: args.lang ?? args.language,
          languageDirectory: args.languageDirectory,
        });
        return flush(key, async () =>
          loadMetadata((await entry(key).adapter.call('metadata', {})) as any),
        );
      }
      case 'unload':
        await remove(key);
        return null;
      case 'eval':
        return evaluate(key, args.expression);
      case 'resolveUrl':
        return { url: await resolveUrl(key, args.path, args.isNovel) };
      default:
        return flush(key, async () => {
          const value = entry(key),
            storage = bindings.storage.module(key).storage;
          if (operation === 'storageGet') {
            if (!value.legacy) {
              const settings = storage.get(V3_SETTINGS_KEY);
              return settings &&
                typeof settings === 'object' &&
                !Array.isArray(settings) &&
                Object.hasOwn(settings, args.storageKey)
                ? (settings as Record<string, unknown>)[args.storageKey]
                : undefined;
            }
            return bindings.storage.get
              ? bindings.storage.get(key, args.storageKey)
              : storage.get(args.storageKey);
          }
          if (operation === 'storageSet') {
            if (!value.legacy) return value.adapter.call('settingSet', args);
            if (bindings.storage.set)
              await bindings.storage.set(key, args.storageKey, args.value);
            else storage.set(args.storageKey, args.value);
            return null;
          }
          if (operation === 'webStorageSet') {
            if (!value.legacy)
              throw new Error('V3 does not expose DOM WebStorage');
            if (!bindings.storage.setWebStorage)
              throw new Error(
                'This host does not support DOM WebStorage snapshots',
              );
            await bindings.storage.setWebStorage(
              key,
              args.localStorage ?? {},
              args.sessionStorage ?? {},
            );
            return null;
          }
          return value.adapter.call(operation, args);
        });
    }
  }
  return { methods, load, get, evaluate, resolveUrl, remove, call };
}
export default init;
