import { createStorageJournal, type StorageMutation } from './storage-journal';
import type { StorageBindings } from './types';

/** Same journal/ack semantics as native storage; persistence lasts only for this host instance. */
export function createMemoryStorage(): StorageBindings {
  const saved = new Map<string, any>();
  return createStorageJournal({
    async loadPluginStorage(id) {
      return JSON.stringify(
        saved.get(id) ?? {
          database: {},
          localStorage: '{}',
          sessionStorage: '{}',
        },
      );
    },
    async applyPluginStorageMutation(id, input) {
      const next = JSON.parse(
        JSON.stringify(
          saved.get(id) ?? {
            database: {},
            localStorage: '{}',
            sessionStorage: '{}',
          },
        ),
      );
      for (const mutation of JSON.parse(input) as StorageMutation[]) {
        if (mutation.type === 'clear') next.database = {};
        else if (mutation.type === 'delete') delete next.database[mutation.key];
        else if (mutation.type === 'set')
          Object.defineProperty(next.database, mutation.key, {
            value: mutation.value,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        else if (mutation.type === 'hostState') next.hostState = mutation.value;
        else {
          next.localStorage = mutation.localStorage;
          next.sessionStorage = mutation.sessionStorage;
        }
      }
      saved.set(id, next);
    },
  });
}
