import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { V3_SETTINGS_KEY } from '../src/runtime/operation-context.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('canonical setting/filter envelopes preserve every definition and effective value', async () => {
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
  assert.deepEqual(settings.values, {mirror:false,session:false,edition:'',secret:''});
  assert.equal(settings.definitions[1].persistence,'session');
  assert.equal(settings.definitions[2].persistence,'until-update');
  assert.equal(settings.definitions[3].type,'password');
  const filters = await runtime.call('plugin.filters', { id:'fixture' });
  assert.equal(filters.definitions[1].type,'number');
  assert.deepEqual(filters.values,{title:'',year:2026});
  await runtime.call('plugin.settingSet', { id: 'fixture', storageKey: 'mirror', value: true });
  assert.equal((await runtime.call('plugin.settings', { id: 'fixture' })).values.mirror, true);
  for (const [storageKey, value] of [['session', true], ['edition', 'new']]) {
    await assert.rejects(runtime.call('plugin.settingSet', { id: 'fixture', storageKey, value }), /workflow|accepted artifact/);
  }
});

test('invalid persisted overrides stay raw while settings DTO and effective context consistently use defaults', async () => {
  const storage = createMemoryStorage();
  const raw = { mirror: 'false', edition: 'removed-option', session: true, obsolete: 'keep' };
  await storage.hydrate('fixture', 'seed');
  storage.module('seed').storage.set(V3_SETTINGS_KEY, raw);
  await storage.flush('seed');
  await storage.remove('seed');
  const runtime = init({ storage });
  await runtime.load('fixture', v3Source({ methods: `
    async getSettings(){return [
      {type:'switch',key:'mirror',label:'Mirror',defaultValue:false},
      {type:'picker',key:'edition',label:'Edition',defaultValue:'current',options:[{label:'Current',value:'current'}]},
      {type:'switch',key:'session',label:'Session',defaultValue:false,persistence:'session'},
    ];},
    async resolveBaseUrl({settings,defaultUrl}){return settings.mirror?'https://mirror.example.org':defaultUrl;},
  ` }));
  const dto = await runtime.call('plugin.settings', { id: 'fixture' });
  assert.equal(dto.values.mirror, false);
  assert.equal(dto.values.edition, 'current');
  assert.equal(dto.values.session, false);
  const metadata = await runtime.call('plugin.metadata', { id: 'fixture' });
  assert.equal(metadata.baseUrl, 'https://example.org');
  const page = await runtime.call('plugin.search', { id: 'fixture', query: 'q', page: 1 });
  assert.deepEqual(JSON.parse(page.items[0].title).settings, { mirror: false, edition: 'current', session: false });
  assert.equal(storage.module('fixture').storage.get(V3_SETTINGS_KEY).mirror, 'false');
  assert.deepEqual(storage.module('fixture').storage.get(V3_SETTINGS_KEY), raw);
  await runtime.call('plugin.settingSet', { id: 'fixture', storageKey: 'mirror', value: true });
  assert.equal((await runtime.call('plugin.settings', { id: 'fixture' })).values.mirror, true);
  assert.equal((await runtime.call('plugin.metadata', { id: 'fixture' })).baseUrl, 'https://example.org');
  assert.deepEqual(storage.module('fixture').storage.get(V3_SETTINGS_KEY), raw);
  assert.deepEqual(storage.getHostState('fixture').persistent, { ...raw, mirror: true });
});
