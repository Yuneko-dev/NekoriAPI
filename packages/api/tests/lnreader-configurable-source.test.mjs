import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

// Same cold-start contract as LNReader's plugins/multi/komga.ts: the plugin reads
// its server URL when the bundle is evaluated, not when the user edits settings.
const selfHosted = `
  const { storage } = require('@libs/storage');
  module.exports.default = {
    id: 'self-hosted', name: 'Self hosted', version: '1',
    site: storage.get('url'),
    pluginSettings: { url: { label: 'URL', value: '' } },
    popularNovels() { return []; },
    parseNovel(path) { return { name: 'Test', path, chapters: [] }; },
    parseChapter() { return '<p>Test</p>'; },
  };
`;
const id = 'self-hosted';
const first = 'https://first.example/';
const second = 'https://second.example/';

test('an unconfigured LNReader source opens settings, gaining only its saved host on the next load', async () => {
  const runtime = init();
  const reload = async () => {
    await runtime.remove(id);
    return runtime.load(id, selfHosted);
  };
  const grantedHosts = async () =>
    (await runtime.call('host.capabilities', { id })).requestPolicy.rules.map(rule => rule.host);
  let source = await runtime.load(id, selfHosted);
  assert.equal(source.metadata.baseUrl, '');
  assert.deepEqual((await source.settings()).values, { url: '' });
  assert.deepEqual(await grantedHosts(), []);
  await source.settingSet({ storageKey: 'url', value: first });
  assert.deepEqual(await grantedHosts(), []);

  source = await reload();
  assert.equal(source.metadata.baseUrl, first);
  assert.deepEqual(await grantedHosts(), ['first.example']);
  await source.settingSet({ storageKey: 'url', value: second });
  assert.deepEqual(await grantedHosts(), ['first.example']);
  source = await reload();
  assert.equal(source.metadata.baseUrl, second);
  assert.deepEqual(await grantedHosts(), ['second.example']);

  await source.settingSet({ storageKey: 'url', value: 'not a URL' });
  source = await reload();
  assert.deepEqual(await grantedHosts(), []);
});

test('an unconfigured address does not let malformed metadata through for other sources', async () => {
  for (const code of [
    selfHosted.replace("site: storage.get('url'),", ''),
    selfHosted.replace("site: storage.get('url'),", 'site: null,'),
    selfHosted.replace("site: storage.get('url'),", 'site: 42,'),
    selfHosted.replace("site: storage.get('url'),", 'site: undefined, isNekoriPlugin: true,'),
    selfHosted.replace("site: storage.get('url'),", 'site: undefined, minApiVersion: 2,'),
    selfHosted.replace("pluginSettings: { url: { label: 'URL', value: '' } },", ''),
  ]) await assert.rejects(init().load(id, code), /Runtime metadata baseUrl must be a string/);
  await assert.rejects(init().load('fixture', v3Source({ manifest: { baseUrl: '' } })), /baseUrl|URL/i);
});

// Reduced from the released Bllate, Erolate and Rulate multisrc filter JSON.
// Native V3 still requires string[]; only the old empty sentinel means "none".
const checkbox = `
  module.exports.default = {
    id: 'rulate-test', name: 'Test', version: '1', site: 'https://example.org',
    filters: { genres: { type: 'Checkbox', label: 'Genres', value: '', options: [{ label: 'Action', value: '52' }] } },
    popularNovels(page, { filters }) {
      const value = filters.genres.value;
      return page === 1 ? [{ path: '/book', name: JSON.stringify(Array.isArray(value) ? value : []) }] : [];
    },
    parseNovel(path) { return { name: 'Test', path, chapters: [] }; },
    parseChapter() { return '<p>Test</p>'; },
  };
`;

test('an empty legacy checkbox default renders and submitted options reach the old browse method', async () => {
  const runtime = init();
  const source = await runtime.load('rulate-test', checkbox);
  const { definitions, values } = await source.filters();
  assert.equal(definitions[0].type, 'checkbox');
  assert.deepEqual(definitions[0].defaultValue, []);
  assert.deepEqual(values.genres, []);
  const browse = filters => source.search({ query: '', page: 1, filters });
  assert.equal((await browse({ genres: ['52'] })).items[0].title, '["52"]');
  assert.equal((await browse({ genres: [] })).items[0].title, '[]');
  await assert.rejects(browse({ genres: '52' }), /Checkbox values must be a string array/);
  const invalid = await init().load('rulate-test', checkbox.replace("value: '', options:", "value: '52', options:"));
  await assert.rejects(invalid.filters(), /Checkbox values must be a string array/);
  const v3 = await init().load('fixture', v3Source({ methods: `
    async getFilters() { return [{ type:'checkbox', key:'genres', label:'Genres', defaultValue:'', options:[{label:'Action', value:'52'}] }]; }
  ` }));
  await assert.rejects(v3.filters(), /Checkbox values must be a string array/);
});
