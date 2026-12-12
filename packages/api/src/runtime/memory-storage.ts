import { cloneJsonValue, type JsonValue, type PluginStorage } from '../sdk';
import type { StorageBindings } from './types';

/** Portable default: real, isolated storage, intentionally ephemeral for this runtime instance. */
export function createMemoryStorage(): StorageBindings {
  type Value = { created: Date; expires?: Date; value: JsonValue };
  const saved = new Map<string, Map<string, Value>>();
  const contexts = new Map<string, Map<string, Value>>();
  const owners = new Map<string, string>();
  type Web = {
    localStorage: Record<string, string>;
    sessionStorage: Record<string, string>;
  };
  const webSaved = new Map<string, Web>(),
    webContexts = new Map<string, Web>();
  function state(key: string) {
    const values = contexts.get(key);
    if (!values)
      throw new Error(`Storage for runtime "${key}" was not hydrated`);
    return values;
  }
  function module(key: string) {
    const storage = {
      get(name: string, raw = false): unknown {
        const values = state(key),
          entry = values.get(name);
        if (entry?.expires && entry.expires.getTime() <= Date.now()) {
          values.delete(name);
          return undefined;
        }
        return entry
          ? raw
            ? structuredCopy(entry)
            : structuredCopy(entry.value)
          : undefined;
      },
      set(name: string, value: JsonValue | undefined, expires?: Date | number) {
        if (value == null) {
          state(key).delete(name);
          return;
        }
        const copy = cloneJsonValue(value);
        state(key).set(name, {
          created: new Date(),
          value: copy,
          ...(expires === undefined ? {} : { expires: new Date(expires) }),
        });
      },
      delete(name: string) {
        state(key).delete(name);
      },
      getAllKeys() {
        return [...state(key).keys()];
      },
      clearAll() {
        state(key).clear();
      },
    } as PluginStorage;
    return {
      storage,
      localStorage: { get: () => webContexts.get(key)!.localStorage },
      sessionStorage: { get: () => webContexts.get(key)!.sessionStorage },
    };
  }
  return {
    hydrate(id, key) {
      owners.set(key, id);
      contexts.set(key, new Map(saved.get(id)));
      webContexts.set(
        key,
        structuredCopy(
          webSaved.get(id) ?? { localStorage: {}, sessionStorage: {} },
        ),
      );
    },
    module,
    flush(key) {
      const id = owners.get(key);
      if (id && !key.startsWith('inspect:')) {
        saved.set(id, new Map(state(key)));
        webSaved.set(id, structuredCopy(webContexts.get(key)!));
      }
    },
    remove(key) {
      owners.delete(key);
      contexts.delete(key);
      webContexts.delete(key);
    },
    setWebStorage(key, localStorage, sessionStorage) {
      webContexts.set(key, structuredCopy({ localStorage, sessionStorage }));
    },
  };
}
function structuredCopy<T>(value: T): T {
  if (value instanceof Date) return new Date(value) as T;
  if (Array.isArray(value)) return value.map(structuredCopy) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, structuredCopy(item)]),
    ) as T;
  return value;
}
