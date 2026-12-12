import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationScope } from '../src/sdk.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';

async function scoped(operation) {
  const storage = createMemoryStorage();
  await storage.hydrate('fixture', 'fixture');
  const backing = storage.module('fixture').storage;
  const scope = createOperationScope();
  const ctx = scope.bindSettingsContext({ defaultBaseUrl: 'https://example.org', savedSettings: {}, fetch, storage: backing });
  try { await scope.run(() => operation(ctx.storage, backing)); }
  finally { scope.dispose(); }
}

test('V3 scoped storage rejects non-JSON input before changing backing storage', async () => {
  const cyclic = {}; cyclic.self = cyclic;
  const symbolKey = { [Symbol('private')]: 'hidden' };
  const getter = { get secret() { throw new Error('getter should not run'); } };
  await scoped((storage, backing) => {
    for (const value of [cyclic, () => {}, 1n, NaN, Infinity, { nested: undefined }, [() => {}], symbolKey, new Date(), getter]) {
      assert.throws(() => storage.set('invalid', value));
      assert.equal(backing.get('invalid'), undefined);
      assert.deepEqual(backing.getAllKeys(), []);
    }
    assert.throws(() => storage.set(1, 'invalid'), /key/);
  });
});

test('V3 scoped storage clones JSON and Date expiry before backing mutation', async () => {
  await scoped((storage, backing) => {
    const value = { nested: { list: [1, null, false] } };
    const expiry = new Date(Date.now() + 60000), originalExpiry = expiry.getTime();
    storage.set('value', value, expiry);
    value.nested.list.push('mutated after set');
    expiry.setTime(0);
    const saved = backing.get('value', true);
    assert.deepEqual(saved.value, { nested: { list: [1, null, false] } });
    assert.equal(saved.expires.getTime(), originalExpiry);
    storage.set('number-expiry', false, originalExpiry);
    assert.equal(backing.get('number-expiry', true).expires.getTime(), originalExpiry);
    storage.set('value', null);
    assert.equal(backing.get('value'), undefined);
    storage.set('number-expiry', undefined);
    assert.equal(backing.get('number-expiry'), undefined);
  });
});

test('V3 scoped storage rejects invalid absolute expirations without replacing existing data', async () => {
  await scoped((storage, backing) => {
    storage.set('value', 'keep');
    for (const expires of [new Date(NaN), NaN, Infinity, -Infinity, 1e100, '100', null, {}]) {
      assert.throws(() => storage.set('value', 'replace', expires), /expiry|timestamp/);
      assert.equal(backing.get('value'), 'keep');
    }
  });
});
