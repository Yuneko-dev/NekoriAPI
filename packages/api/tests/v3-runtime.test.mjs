import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { rawChapter, rawWork, v3Source } from './plugin-fixtures.mjs';

const call = (runtime, method, args = {}) => runtime.call(`plugin.${method}`, { id: 'fixture', ...args });
async function load(options) {
  const runtime = init({ capabilities: { enforceHostPermissions: true } });
  await runtime.load('fixture', v3Source(options));
  return runtime;
}

test('production CommonJS V3 load and numeric page N preserve opaque identities and explicit hasNextPage false', async () => {
  const runtime = await load();
  const page = await call(runtime, 'homepageAction', { action: { type: 'popular' }, page: 8 });
  assert.equal(page.hasNextPage, false);
  assert.equal(page.items[0].path, rawWork);
  assert.equal(JSON.parse(page.items[0].title).page, 8);
  const loadedPage=await runtime.get('fixture').homepageAction({action:{type:'popular'},page:8});
  assert.deepEqual(loadedPage,page);
  const chapter = await call(runtime, 'chapter', { path: rawChapter, work: rawWork });
  assert.deepEqual(JSON.parse(chapter.html), { path: rawChapter, work: rawWork, baseUrl: 'https://example.org', settings: {} });
});

test('a single V3 plugin returns flat, volume and paged novels independently', async () => {
  const runtime = await load({ methods: `
    async details({path}) {
      const chapters=[{path:'//chapter//1#raw',title:'One',...(path==='volume'?{page:' Volume 01 '}: {})}];
      return {path,title:path,layout:path,chapters,...(path==='paged'?{totalPages:9}: {})};
    },
    async getChapterPage({path,page}) { return {chapters:[{path:path+'//'+page+'#raw',title:'Page '+page}]}; },
  ` });
  for (const layout of ['flat', 'volume', 'paged']) {
    const novel = await call(runtime, 'details', { path: layout });
    assert.equal(novel.layout, layout);
    assert.equal(novel.chapters[0].path, '//chapter//1#raw');
    assert.equal(novel.chapters[0].page, layout === 'volume' ? ' Volume 01 ' : undefined);
  }
  const page = await call(runtime, 'getChapterPage', { path: 'paged', page: 8 });
  assert.equal(page.chapters[0].path, 'paged//8#raw');
  assert.equal(page.chapters[0].page, undefined);
});

test('checkpoint policy and effective chapter type survive the native DTO boundary', async () => {
  const runtime = await load({ manifest: { defaultContentType: 'video' }, methods: `
    async chapter({path}) {
      if(path==='checkpoint') return {state:'checkpoint',message:'Solve <captcha>',noCache:true,noPrefetch:true};
      return {state:'ready',html:'<p>ready</p>'};
    },
  ` });
  const ready = await call(runtime, 'chapter', { path: 'ready', work: rawWork });
  assert.equal(ready.contentType, 'video');
  const checkpoint = await call(runtime, 'chapter', { path: 'checkpoint', work: rawWork });
  assert.equal(checkpoint.contentType, 'video');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  assert.equal(checkpoint.message, 'Solve <captcha>');
  assert.equal(checkpoint.html, '<p>Solve &lt;captcha&gt;</p>');
  const canonical = await call(runtime, 'chapter', { path: 'checkpoint', work: rawWork });
  assert.equal(canonical.contentType, 'video');
  assert.equal(canonical.message, 'Solve <captcha>');
  assert.equal(canonical.html, '<p>Solve &lt;captcha&gt;</p>');
  assert.equal(canonical.type, undefined);
  assert.equal(canonical.checkpointMessage, undefined);
});

test('settings change immediately but V3 filters and links keep the loaded base until restart', async () => {
  const runtime = await load({ methods: `
    async getSettings({savedSettings}) { await Promise.resolve(); return [
      {type:'switch',key:'mirror',label:'Mirror',defaultValue:false},
      {type:'number',key:'count',label:'Count',defaultValue:0,min:0,max:9},
      {type:'text',key:'term',label:'Term',defaultValue:''},
      {type:'switch',key:'session',label:'Session',defaultValue:false,persistence:'session'},
    ]; },
    async resolveBaseUrl({settings,defaultUrl}) { return settings.mirror?'https://mirror.example.org':defaultUrl; },
    async getFilters(ctx) { return [{type:'text',key:'title',label:ctx.baseUrl,defaultValue:'',autocomplete:true}]; },
    async resolveUrl({ctx,path,kind}) { return ctx.baseUrl+'|'+path+'|'+kind; },
  `, registration: `
    events.handle(NekoriEvents.FilterAutocomplete, async ({key,query,values}) => [{label:key+query,value:query}]);
  ` });
  const first = await call(runtime, 'search', { query: rawWork, page: 7 });
  const initial = JSON.parse(first.items[0].title);
  assert.deepEqual(initial.settings, { mirror: false, count: 0, term: '', session: false });
  await call(runtime, 'settingSet', { storageKey: 'mirror', value: true });
  assert.equal((await runtime.get('fixture').resolveUrl({path:rawWork,kind:'work'})).url, 'https://example.org|' + rawWork + '|work');
  const filters = await call(runtime, 'filters');
  assert.equal(filters.definitions[0].label, 'https://example.org');
  const suggestions = await call(runtime, 'filterSuggestions', { filterKey: 'title', query: 'ab' });
  assert.deepEqual(suggestions.suggestions, [{ label: 'titleab', value: 'ab' }]);
  await assert.rejects(call(runtime, 'settingSet', { storageKey: 'count', value: 10 }), /value|range|maximum|max/i);
  await assert.rejects(call(runtime, 'settingSet', { storageKey: 'session', value: true }), /session|support|TODO/i);
});

test('unauthorized origin and unsupported document-start requests fail explicitly', async () => {
  for (const field of ["origin:'https://not-authorized.example'", "injectDocumentStartJavaScript:'window.init()'"]) {
    const runtime = await load({ methods: `async chapter(){return {state:'ready',html:'<p>body</p>',${field}};},` });
    await assert.rejects(call(runtime, 'chapter', { path: rawChapter, work: rawWork }), /Host permission denied|does not support document-start/i);
    await assert.rejects(call(runtime, 'chapter', { path: rawChapter, work: rawWork }), /Host permission denied|does not support document-start/i);
  }
});

test('V3 rejects invalid pages, malformed results and unsupported API dispatch', async () => {
  const runtime = await load();
  for (const page of [0, -1, 1.1, '2', null, NaN, Infinity]) {
    await assert.rejects(call(runtime, 'homepageAction', { action: { type: 'popular' }, page }), /page/i);
  }
  const invalid = await load({ browse: `return {items:[],hasNextPage:'false'};` });
  await assert.rejects(call(invalid, 'homepageAction', { action: { type: 'popular' }, page: 1 }), /hasNextPage|boolean/i);
  for (const apiVersion of [0, 4, '3']) {
    const source = v3Source({ manifest: { apiVersion } });
    await assert.rejects(init().load('fixture', source), /apiVersion|API|version/i);
  }
});

test('replacing a loaded V3 key keeps the new implementation and inspection removal leaves it registered', async () => {
  const runtime = await load();
  const updated = v3Source({ manifest: { name: 'Updated', version: '3.0.1' }, methods: `async renderHomepage(){return [{type:'latest'}];},` });
  await runtime.load('fixture', updated);
  await runtime.load('fixture', v3Source({ manifest: { name: 'Candidate' } }), 'inspect:fixture');
  assert.equal(runtime.get('fixture').metadata.name, 'Updated');
  assert.equal(runtime.get('inspect:fixture').metadata.name, 'Candidate');
  await runtime.remove('inspect:fixture');
  assert.deepEqual(await call(runtime, 'homepage'), [{ type: 'latest' }]);
  assert.throws(() => runtime.get('inspect:fixture'), /not loaded/);
});

test('invalid call arguments and missing raw chapter work identity fail before successful output', async () => {
  const runtime = await load();
  for (const args of [undefined, null, 4, {}, { id: 2 }]) {
    await assert.rejects(runtime.call('plugin.homepage', args), /id/i);
  }
  await assert.rejects(runtime.call('plugin.missing', { id: 'fixture' }), /Unsupported/);
  await assert.rejects(runtime.call('plugin.homepage', { id: 'missing' }), /not loaded/);
  for (const work of [undefined, null, 3]) {
    await assert.rejects(call(runtime, 'chapter', { path: rawChapter, work }), /work path/i);
  }
  const empty = await call(runtime, 'details', { path: '' });
  assert.equal(empty.path, '');
  const chapter = await call(runtime, 'chapter', { path: rawChapter, work: '' });
  assert.equal(JSON.parse(chapter.html).work, '');
});
