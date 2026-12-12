import type { PluginStorage } from '../sdk';

export interface StorageHost {
  loadPluginStorage(pluginId: string): Promise<string>;
  applyPluginStorageMutation(
    pluginId: string,
    mutations: string,
  ): Promise<unknown>;
}

type StoredValue = {
  created: number;
  expires?: number;
  value: unknown;
};

type StorageMutation =
  | { type: 'set'; key: string; value: string }
  | { type: 'delete'; key: string }
  | { type: 'clear' }
  | {
      type: 'webStorage';
      localStorage: string;
      sessionStorage: string;
    };

type Snapshot = {
  database: Record<string, string>;
  localStorage: string;
  sessionStorage: string;
};

type PluginStorageContext = {
  pluginId: string;
  values: Map<string, StoredValue>;
  mutations: StorageMutation[];
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
};

export function createStorageBindings(host: StorageHost) {
  const contexts = new Map<string, PluginStorageContext>();
  const writers = new Map<string, Promise<void>>();

  function parseSnapshot(value: string): Record<string, string> {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        return Object.fromEntries(
          Object.entries(parsed).map(([key, item]) => [key, String(item)]),
        );
      }
    } catch {
      // Fall through to an empty Web Storage snapshot.
    }
    return {};
  }

  function parseStoredValue(value: string): StoredValue {
    try {
      const parsed = JSON.parse(value) as Partial<StoredValue>;
      if ('value' in parsed && typeof parsed.created === 'number') {
        return parsed as StoredValue;
      }
    } catch {
      // Legacy storage entries were plain strings.
    }
    return { created: 0, value };
  }

  async function hydratePluginStorage(
    pluginId: string,
    runtimeKey: string,
  ): Promise<void> {
    const snapshot = JSON.parse(
      await host.loadPluginStorage(pluginId),
    ) as Snapshot;
    contexts.set(runtimeKey, {
      pluginId,
      values: new Map(
        Object.entries(snapshot.database).map(([key, value]) => [
          key,
          parseStoredValue(value),
        ]),
      ),
      mutations: [],
      localStorage: parseSnapshot(snapshot.localStorage),
      sessionStorage: parseSnapshot(snapshot.sessionStorage),
    });
  }

  function context(runtimeKey: string): PluginStorageContext {
    const value = contexts.get(runtimeKey);
    if (!value) {
      throw new Error(`Storage for runtime "${runtimeKey}" was not hydrated`);
    }
    return value;
  }

  function storageModule(runtimeKey: string) {
    const state = context(runtimeKey);
    return {
      storage: {
        get(key: string, raw = false): unknown {
          const stored = state.values.get(key);
          if (!stored) return undefined;
          if (stored.expires !== undefined && stored.expires <= Date.now()) {
            state.values.delete(key);
            state.mutations.push({ type: 'delete', key });
            return undefined;
          }
          return raw
            ? {
                created: new Date(stored.created),
                ...(stored.expires === undefined
                  ? {}
                  : { expires: new Date(stored.expires) }),
                value: stored.value,
              }
            : stored.value;
        },
        set(key: string, value: unknown, expires?: Date | number): void {
          if (value === undefined || value === null) {
            this.delete(key);
            return;
          }
          const stored: StoredValue = {
            created: Date.now(),
            ...(expires === undefined
              ? {}
              : {
                  expires:
                    expires instanceof Date ? expires.getTime() : expires,
                }),
            value,
          };
          // A serialization failure must not alter the synchronous snapshot without a queued write.
          const serialized = JSON.stringify(stored);
          state.values.set(key, stored);
          state.mutations.push({
            type: 'set',
            key,
            value: serialized,
          });
        },
        delete(key: string): void {
          state.values.delete(key);
          state.mutations.push({ type: 'delete', key });
        },
        getAllKeys(): string[] {
          return Array.from(state.values.keys());
        },
        clearAll(): void {
          state.values.clear();
          state.mutations.push({ type: 'clear' });
        },
      } as PluginStorage,
      localStorage: { get: () => state.localStorage },
      sessionStorage: { get: () => state.sessionStorage },
    };
  }

  function getPluginStorageValue(runtimeKey: string, key: string): unknown {
    const module = storageModule(runtimeKey) as {
      storage: { get(storageKey: string): unknown };
    };
    return module.storage.get(key);
  }

  async function setPluginStorageValue(
    runtimeKey: string,
    key: string,
    value: unknown,
  ): Promise<void> {
    const module = storageModule(runtimeKey) as {
      storage: { set(storageKey: string, storedValue: unknown): void };
    };
    module.storage.set(key, value);
    await flushPluginStorage(runtimeKey);
  }

  async function setPluginWebStorage(
    runtimeKey: string,
    localStorage: Record<string, string>,
    sessionStorage: Record<string, string>,
  ): Promise<void> {
    const state = context(runtimeKey);
    state.localStorage = localStorage;
    state.sessionStorage = sessionStorage;
    state.mutations.push({
      type: 'webStorage',
      localStorage: JSON.stringify(localStorage),
      sessionStorage: JSON.stringify(sessionStorage),
    });
    await flushPluginStorage(runtimeKey);
  }

  async function flushPluginStorage(runtimeKey: string): Promise<void> {
    const state = contexts.get(runtimeKey);
    if (!state || state.mutations.length === 0) return;
    if (runtimeKey.startsWith('inspect:')) {
      state.mutations.length = 0;
      return;
    }
    const previous = writers.get(state.pluginId) ?? Promise.resolve();
    const write = previous
      .catch(() => {})
      .then(async () => {
        const mutations = state.mutations.splice(0);
        if (mutations.length === 0) return;
        try {
          await host.applyPluginStorageMutation(
            state.pluginId,
            JSON.stringify(mutations),
          );
        } catch (error) {
          state.mutations.unshift(...mutations);
          throw error;
        }
      });
    writers.set(state.pluginId, write);
    try {
      await write;
    } finally {
      if (writers.get(state.pluginId) === write) writers.delete(state.pluginId);
    }
  }

  function removePluginStorageContext(runtimeKey: string): void {
    contexts.delete(runtimeKey);
  }

  return {
    hydrate: hydratePluginStorage,
    module: storageModule,
    flush: flushPluginStorage,
    remove: removePluginStorageContext,
    get: getPluginStorageValue,
    set: setPluginStorageValue,
    setWebStorage: setPluginWebStorage,
  };
}
