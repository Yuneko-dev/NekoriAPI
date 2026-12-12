import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorageBindings } from '../src/react-native/storage.ts';

const empty = () => JSON.stringify({ database: {}, localStorage: '{}', sessionStorage: '{}' });

test('production persistence binding discards inspection commits and isolates contexts', async () => {
  const commits = [];
  const binding = createStorageBindings({
    loadPluginStorage: async () => empty(),
    applyPluginStorageMutation: async (id, batch) => commits.push([id, JSON.parse(batch)]),
  });
  await binding.hydrate('fixture', 'fixture');
  await binding.hydrate('fixture', 'inspect:fixture');
  binding.module('fixture').storage.set('key', 'live');
  binding.module('inspect:fixture').storage.set('key', 'candidate');
  await binding.flush('inspect:fixture');
  assert.equal(commits.length, 0);
  assert.equal(binding.get('inspect:fixture', 'key'), 'candidate');
  assert.equal(binding.get('fixture', 'key'), 'live');
  await binding.flush('fixture');
  assert.equal(commits.length, 1);
  assert.equal(JSON.parse(commits[0][1][0].value).value, 'live');
});

test('failed native persistence acknowledgement retains mutations for retry', async () => {
  const commits = [];
  let reject = true;
  const binding = createStorageBindings({
    loadPluginStorage: async () => empty(),
    async applyPluginStorageMutation(id, batch) {
      commits.push(JSON.parse(batch));
      if (reject) throw new Error('disk unavailable');
    },
  });
  await binding.hydrate('fixture', 'fixture');
  const storage = binding.module('fixture').storage;
  storage.set('first', 1);
  await assert.rejects(binding.flush('fixture'), /disk unavailable/);
  storage.set('second', 2);
  reject = false;
  await binding.flush('fixture');
  assert.deepEqual(commits.map(batch => batch.map(item => item.key)), [['first'], ['first', 'second']]);
  await binding.flush('fixture');
  assert.equal(commits.length, 2);
});

test('persistence factories retain no ambient state across host instances', async () => {
  const host = { loadPluginStorage: async () => empty(), applyPluginStorageMutation: async () => {} };
  const one = createStorageBindings(host), two = createStorageBindings(host);
  await one.hydrate('same', 'same');
  await two.hydrate('same', 'same');
  one.module('same').storage.set('value', false);
  assert.equal(one.get('same', 'value'), false);
  assert.equal(two.get('same', 'value'), undefined);
});

test('overlapping native flushes serialize failed batch retry before newer mutations', async () => {
  const commits = [];
  let release;
  const entered = new Promise(resolve => { release = resolve; });
  let rejectFirst;
  const firstAck = new Promise((resolve, reject) => { rejectFirst = reject; });
  const binding = createStorageBindings({
    loadPluginStorage: async () => empty(),
    async applyPluginStorageMutation(id, batch) {
      commits.push(JSON.parse(batch));
      if (commits.length === 1) { release(); await firstAck; }
    },
  });
  await binding.hydrate('fixture', 'fixture');
  const storage = binding.module('fixture').storage;
  storage.set('first', 1);
  const first = binding.flush('fixture');
  const firstFailure = assert.rejects(first, /first write failed/);
  await entered;
  storage.set('second', 2);
  const second = binding.flush('fixture');
  assert.equal(commits.length, 1);
  rejectFirst(new Error('first write failed'));
  await firstFailure;
  await second;
  assert.deepEqual(commits.map(batch => batch.map(item => item.key)), [['first'], ['first', 'second']]);
});

test('legacy serialization failure leaves no transient mutation or key in native storage snapshot', async () => {
  const commits = [];
  const binding = createStorageBindings({
    loadPluginStorage: async () => empty(),
    applyPluginStorageMutation: async (id, batch) => commits.push(JSON.parse(batch)),
  });
  await binding.hydrate('fixture', 'fixture');
  const storage = binding.module('fixture').storage;
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => storage.set('transient', cyclic), /circular|cyclic/i);
  assert.equal(storage.get('transient'), undefined);
  assert.deepEqual(storage.getAllKeys(), []);
  await binding.flush('fixture');
  assert.deepEqual(commits, []);
  storage.set('existing', 'keep');
  assert.throws(() => storage.set('existing', cyclic), /circular|cyclic/i);
  assert.equal(storage.get('existing'), 'keep');
  await binding.flush('fixture');
  assert.equal(commits[0].length, 1);
  assert.equal(JSON.parse(commits[0][0].value).value, 'keep');
});
