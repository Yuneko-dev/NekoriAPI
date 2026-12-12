import {
  callLegacy,
  legacyUrl,
  prepareLegacy,
} from '../adapters/legacy-adapter';
import { V3Adapter } from '../adapters/v3-adapter';
import { evaluateExpression, evaluateSource } from './evaluate';
import { createMemoryStorage } from './memory-storage';
import { V3_SETTINGS_KEY } from './operation-context';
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
        const v3 =
          raw.apiVersion === 3
            ? new V3Adapter(raw, key, bindings, options)
            : undefined;
        const facade = v3?.facade ?? prepareLegacy(raw, bindings);
        if (v3) Object.assign(facade, await v3.call('metadata', {}));
        entries.set(key, { id, key, raw, facade, v3 });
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
      if (value.v3)
        return (
          (await value.v3.call('resolveUrl', { path, isNovel })) as {
            url: string;
          }
        ).url;
      try {
        return await legacyUrl(value.raw, path, isNovel);
      } catch {
        return path;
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
        const plugin = await load(
          args.id,
          args.code,
          key,
          args.validateId ?? true,
          {
            language: args.lang ?? args.language,
            languageDirectory: args.languageDirectory,
          },
        );
        return loadMetadata(plugin);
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
            if (value.v3) {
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
            if (value.v3) return value.v3.call('settingSet', args);
            if (bindings.storage.set)
              await bindings.storage.set(key, args.storageKey, args.value);
            else storage.set(args.storageKey, args.value);
            return null;
          }
          if (operation === 'webStorageSet') {
            if (value.v3) throw new Error('V3 does not expose DOM WebStorage');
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
          return value.v3
            ? value.v3.call(operation, args)
            : callLegacy(value.raw, value.id, operation, args, bindings);
        });
    }
  }
  return { methods, load, get, evaluate, resolveUrl, remove, call };
}
export default init;
