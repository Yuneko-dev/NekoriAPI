import { cloneJsonValue } from '../schema/values';
import type { PluginStorage, StoredValue } from './context-types';
import type { JsonValue } from './input-types';

export function bindOperationStorage(
  storage: PluginStorage,
  assertActive: () => void,
): PluginStorage {
  function get(key: string, raw: true): StoredValue | undefined;
  function get(key: string, raw?: false): JsonValue | undefined;
  function get(key: string, raw: boolean): JsonValue | StoredValue | undefined;
  function get(key: string, raw?: boolean) {
    assertActive();
    return raw === undefined ? storage.get(key) : storage.get(key, raw);
  }
  return {
    get,
    set(key, value, expires) {
      assertActive();
      if (typeof key !== 'string')
        throw new Error('Storage key must be a string');
      const detached = value == null ? value : cloneJsonValue(value);
      let expiration: Date | number | undefined;
      if (expires !== undefined) {
        if (!(expires instanceof Date) && typeof expires !== 'number')
          throw new Error(
            'Storage expiry must be an absolute Date or epoch milliseconds',
          );
        const millis = expires instanceof Date ? expires.getTime() : expires;
        if (
          !Number.isFinite(millis) ||
          !Number.isFinite(new Date(millis).getTime())
        )
          throw new Error('Storage expiry must be a valid absolute timestamp');
        expiration = expires instanceof Date ? new Date(millis) : millis;
      }
      // A hostile proxy may synchronously cancel while its data shape is inspected.
      assertActive();
      storage.set(key, detached, expiration);
    },
    delete(key) {
      assertActive();
      storage.delete(key);
    },
    getAllKeys() {
      assertActive();
      return storage.getAllKeys();
    },
    clearAll() {
      assertActive();
      storage.clearAll();
    },
  };
}
