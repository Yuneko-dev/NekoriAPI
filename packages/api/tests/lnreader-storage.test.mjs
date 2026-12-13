import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { createStorageBindings } from '../src/react-native/storage.ts';

function bundle({ id = 'storage-source', markers = '', before = '', script }) {
  return `
    const {storage,localStorage,sessionStorage} = require('@libs/storage');
    ${before}
    module.exports.default = {
      id:${JSON.stringify(
        id,
      )}, name:'Storage', version:'1', lang:'English', site:'https://reader.example',
      webStorageUtilized:true, ${markers}
      popularNovels:()=>[], parseChapter:()=>'', parseNovel(path){
        const inspect=()=>{${script}};
        return { path, name:JSON.stringify(inspect()), chapters:[{path:'1',name:'One'}] };
      },
    };`;
}
async function read(source, path = 'read') {
  return JSON.parse((await source.details({ path })).title);
}

test('unmarked LNReader keeps null, reports ISO creation and millisecond expiry on the established native wire', async t => {
  const now = 1735689600000;
  t.mock.method(Date, 'now', () => now);
  const commits = [];
  const storage = createStorageBindings({
    loadPluginStorage: async () => JSON.stringify({ database: {} }),
    applyPluginStorageMutation: async (id, wire) =>
      commits.push(...JSON.parse(wire)),
  });
  const source = await init({ storage }).load(
    'storage-source',
    bundle({
      script: `
    storage.set('explicit',null,new Date(Date.now()+1000));
    storage.set('past','discard',Date.now()-1);
    storage.set('zero','stay',0);
    storage.set('at-boundary','not yet expired',Date.now());
    const keysBefore=storage.getAllKeys();
    return {raw:storage.get('explicit',true), value:storage.get('explicit'), missing:storage.get('absent')===undefined,
      expired:storage.get('past')===undefined, keysBefore, keysAfter:storage.getAllKeys(),
      zero:storage.get('zero',true), boundary:storage.get('at-boundary')};`,
    }),
  );
  const out = await read(source);
  assert.deepEqual(out.raw, {
    created: new Date(now).toISOString(),
    value: null,
    expires: now + 1000,
  });
  assert.equal(out.value, null);
  assert.equal(out.missing, true);
  assert.equal(out.expired, true);
  assert.ok(out.keysBefore.includes('past'));
  assert.ok(!out.keysAfter.includes('past'));
  assert.equal(out.zero.expires, 0);
  assert.equal(out.zero.value, 'stay');
  assert.equal(out.boundary, 'not yet expired');
  const wire = commits.find(x => x.type === 'set' && x.key === 'explicit');
  assert.deepEqual(JSON.parse(wire.value), {
    created: now,
    expires: now + 1000,
    value: null,
  });
});

test('uncaptured, captured empty, and populated document snapshots round trip separately with no cross-plugin or retained access', async () => {
  const held = [];
  const runtime = init({
    storage: createMemoryStorage(),
    modules: { probe: { capture: x => held.push(x) } },
  });
  const fields = {
    before: `const uncapturedAtLoad=localStorage.get()===undefined; require('probe').capture(()=>localStorage.get());`,
    script: `const local=localStorage.get(),session=sessionStorage.get();
      if(local) local.injected='ephemeral';
      return {uncapturedAtLoad, local:localStorage.get()??null, session:session??null};`,
  };
  const one = await runtime.load('one', bundle({ id: 'one', ...fields }));
  const two = await runtime.load('two', bundle({ id: 'two', ...fields }));
  assert.deepEqual(await read(one), {
    uncapturedAtLoad: true,
    local: null,
    session: null,
  });
  await runtime.call('host.documentStorageSet', {
    id: 'one',
    localStorage: {},
    sessionStorage: { token: 'ok' },
  });
  assert.deepEqual(await read(one), {
    uncapturedAtLoad: true,
    local: {},
    session: { token: 'ok' },
  });
  assert.deepEqual(await read(two), {
    uncapturedAtLoad: true,
    local: null,
    session: null,
  });
  await runtime.remove('one');
  const reopened = await runtime.load('one', bundle({ id: 'one', ...fields }));
  assert.deepEqual(await read(reopened), {
    uncapturedAtLoad: false,
    local: {},
    session: { token: 'ok' },
  });
  assert.throws(held[0]);
});

test('format is fixed after evaluation, not switched by a dependency in a later operation', async () => {
  const source = await init({}).load(
    'storage-source',
    bundle({
      script: `
    require('@nekori/api/plugin');
    storage.set('x', null);
    return [storage.get('x') === null, typeof storage.get('x',true)?.created];`,
    }),
  );
  assert.deepEqual(await read(source), [true, 'string']);
});

for (const [label, markers, before] of [
  ['V1', 'isNekoriPlugin:true,', ''],
  ['V2', 'minApiVersion:2,', ''],
  ['Nekori SDK import', '', 'require("@nekori/api/plugin");'],
])
  test(`${label} keeps Nekori raw dates, null deletion and default empty snapshots even when storage was imported first`, async () => {
    const source = await init({}).load(
      'storage-source',
      bundle({
        markers,
        before,
        script: `
    storage.set('x','abc',Date.now()+60000);
    const raw=storage.get('x',true);storage.set('x',null);
    return { created:raw.created instanceof Date,expires:raw.expires instanceof Date,
      deleted:!storage.getAllKeys().includes('x'),local:localStorage.get(),session:sessionStorage.get() };`,
      }),
    );
    assert.deepEqual(await read(source), {
      created: true,
      expires: true,
      deleted: true,
      local: {},
      session: {},
    });
  });
