import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { V3_SETTINGS_KEY } from '../src/runtime/operation-context.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('unsupported native setting/filter rows preserve neighboring supported controls', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `
    async getSettings(){return [
      {type:'switch',key:'mirror',label:'Mirror',defaultValue:false},
      {type:'switch',key:'session',label:'Session',defaultValue:false,persistence:'session'},
      {type:'text',key:'edition',label:'Edition',defaultValue:'',persistence:'until-update'},
      {type:'password',key:'secret',label:'Secret',defaultValue:''},
    ];},
    async getFilters(){return [
      {type:'text',key:'title',label:'Title',defaultValue:''},
      {type:'number',key:'year',label:'Year',defaultValue:2026,min:2000,max:2100},
    ];},
  ` }));
  const settings = await runtime.call('plugin.settings', { id: 'fixture' });
  assert.equal(settings.mirror.type, 'Switch');
  assert.equal(settings.mirror.value, false);
  for (const key of ['session', 'edition', 'secret']) {
    assert.equal(settings[key].type, 'Unsupported');
    assert.match(settings[key].reason, /TODO/);
    assert.equal(typeof settings[key].label, 'string');
  }
  const filters = await runtime.call('plugin.filters', { id: 'fixture' });
  assert.equal(filters.title.type, 'Text');
  assert.equal(filters.title.value, '');
  assert.equal(filters.year.type, 'Unsupported');
  assert.equal(filters.year.value, 2026);
  assert.match(filters.year.reason, /TODO.*number/);
  await runtime.call('plugin.storageSet', { id: 'fixture', storageKey: 'mirror', value: true });
  assert.equal((await runtime.call('plugin.settings', { id: 'fixture' })).mirror.value, true);
  for (const [storageKey, value] of [['session', true], ['edition', 'new']]) {
    await assert.rejects(runtime.call('plugin.storageSet', { id: 'fixture', storageKey, value }), /TODO|lifecycle/);
  }
});

test('invalid persisted overrides stay raw while settings DTO and effective context consistently use defaults', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load('fixture', v3Source({ methods: `
    async getSettings(){return [
      {type:'switch',key:'mirror',label:'Mirror',defaultValue:false},
      {type:'picker',key:'edition',label:'Edition',defaultValue:'current',options:[{label:'Current',value:'current'}]},
      {type:'switch',key:'session',label:'Session',defaultValue:false,persistence:'session'},
    ];},
    async resolveBaseUrl({settings,defaultUrl}){return settings.mirror?'https://mirror.example.org':defaultUrl;},
  ` }));
  const raw = { mirror: 'false', edition: 'removed-option', session: true, obsolete: 'keep' };
  storage.module('fixture').storage.set(V3_SETTINGS_KEY, raw);
  const dto = await runtime.call('plugin.settings', { id: 'fixture' });
  assert.equal(dto.mirror.value, false);
  assert.equal(dto.edition.value, 'current');
  assert.equal(dto.session.value, false);
  const metadata = await runtime.call('plugin.metadata', { id: 'fixture' });
  assert.equal(metadata.site, 'https://example.org');
  const page = await runtime.call('plugin.search', { id: 'fixture', query: 'q', page: 1 });
  assert.deepEqual(JSON.parse(page.items[0].title).settings, { mirror: false, edition: 'current', session: false });
  assert.equal(await runtime.call('plugin.storageGet', { id: 'fixture', storageKey: 'mirror' }), 'false');
  assert.deepEqual(storage.module('fixture').storage.get(V3_SETTINGS_KEY), raw);
  await runtime.call('plugin.storageSet', { id: 'fixture', storageKey: 'mirror', value: true });
  assert.equal((await runtime.call('plugin.settings', { id: 'fixture' })).mirror.value, true);
  assert.equal((await runtime.call('plugin.metadata', { id: 'fixture' })).site, 'https://mirror.example.org');
  assert.deepEqual(storage.module('fixture').storage.get(V3_SETTINGS_KEY), { ...raw, mirror: true });
});
