import { adaptLegacy } from '../adapters/legacy-adapter';
import {
  normalizeCatalog,
  normalizeCatalogMetadata,
} from '../catalog/normalize';
import { evaluateSource } from './evaluate';
import { type LoadedSource, loadedSource } from './loaded-source';
import { createMemoryStorage } from './memory-storage';
import { methods } from './methods';
import { SourceRuntime } from './source-runtime';
import type { HostBindings, LoadOptions, RuntimeBindings } from './types';
export { methods } from './methods';

/** All authored formats become canonical operations before any public source is returned. */
export function init(host: HostBindings = {}) {
  const bindings: RuntimeBindings = {
    ...host,
    storage: host.storage ?? createMemoryStorage(),
  };
  const entries = new Map<
    string,
    { runtime: SourceRuntime; source: LoadedSource; documentStorage: boolean }
  >();
  const contexts = new Set<string>();
  function entry(key: string) {
    const value = entries.get(key);
    if (!value) throw new Error(`Plugin "${key}" is not loaded`);
    return value;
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
  async function remove(key: string) {
    if (!contexts.has(key)) return;
    await bindings.storage.flush(key);
    await bindings.storage.remove(key);
    entries.delete(key);
    contexts.delete(key);
  }
  async function load(
    id: string,
    code: string,
    key = id,
    validateId = true,
    options: LoadOptions = {},
  ): Promise<LoadedSource> {
    if (contexts.has(key)) await remove(key);
    await bindings.storage.hydrate(id, key);
    contexts.add(key);
    let flushed = false;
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
        const legacy =
          raw.apiVersion !== 3 ? adaptLegacy(raw, key, bindings) : undefined;
        const runtime = new SourceRuntime(
          legacy?.plugin ?? raw,
          key,
          bindings,
          options,
          legacy?.compatibility,
        );
        const metadata = await runtime.metadata();
        const source = loadedSource(metadata, (method, args) =>
          flush(key, () => {
            if (entry(key).source !== source)
              throw new Error('Loaded source has been replaced');
            return runtime.call(method, args);
          }),
        );
        entries.set(key, {
          runtime,
          source,
          documentStorage: legacy?.compatibility.documentStorage === true,
        });
        return source;
      } finally {
        await bindings.storage.flush(key);
        flushed = true;
      }
    } catch (error) {
      if (flushed) {
        entries.delete(key);
        await bindings.storage.remove(key);
        contexts.delete(key);
      }
      throw error;
    }
  }
  async function call(method: string, args: any): Promise<unknown> {
    if (!methods.includes(method))
      throw new Error(`Unsupported runtime method: ${method}`);
    if (method === 'pluginCatalog.normalize') return normalizeCatalog(args);
    if (method === 'pluginCatalog.normalizeMetadata')
      return normalizeCatalogMetadata(args);
    if (!args || typeof args !== 'object' || typeof args.id !== 'string')
      throw new Error('Plugin call requires id');
    const key = args.key ?? args.id;
    if (method === 'plugin.load')
      return (
        await load(args.id, args.code, key, args.validateId ?? true, {
          language: args.language,
          languageDirectory: args.languageDirectory,
        })
      ).metadata;
    if (method === 'plugin.unload') {
      await remove(key);
      return null;
    }
    if (method === 'host.capabilities')
      return { documentStorage: entry(key).documentStorage };
    return flush(key, async () => {
      const value = entry(key);
      if (method === 'host.documentStorageSet') {
        if (!value.documentStorage)
          throw new Error('Source does not use document storage');
        if (!bindings.storage.setWebStorage)
          throw new Error(
            'This host does not support document storage snapshots',
          );
        await bindings.storage.setWebStorage(
          key,
          args.localStorage ?? {},
          args.sessionStorage ?? {},
        );
        return null;
      }
      return method === 'plugin.metadata'
        ? value.runtime.metadata()
        : value.runtime.call(method.slice('plugin.'.length), args);
    });
  }
  return Object.freeze({
    methods,
    load,
    get: (key: string) => entry(key).source,
    remove,
    call,
  });
}
export default init;
