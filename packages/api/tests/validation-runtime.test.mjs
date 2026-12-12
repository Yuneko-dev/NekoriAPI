import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('JavaScript settings authors receive runtime schema validation before defaults run', async () => {
  const schemas = [
    [{ type: 'picker', key: 'one', label: 'One', options: [{ label: 'A', value: 'a' }, { label: 'Again', value: 'a' }], defaultValue: 'a' }],
    [{ type: 'switch', key: 'same', label: 'One', defaultValue: false }, { type: 'switch', key: 'same', label: 'Two', defaultValue: true }],
    [{ type: 'number', key: 'n', label: 'N', min: 2, max: 1, defaultValue: 1 }],
    [{ type: 'number', key: 'n', label: 'N', step: 0, defaultValue: 1 }],
    [{ type: 'switch', key: 'b', label: 'B', defaultValue: 'false' }],
    [{ type: 'picker', key: 'p', label: 'P', options: [{ label: 'A', value: 'a' }], defaultValue: 'unknown' }],
    [{ type: 'color', key: 'c', label: 'C', defaultValue: '#fff' }],
    [{ type: 'xcheckbox', key: 'x', label: 'X', options: [{ label: 'A', value: 'a' }], defaultValue: { include: ['a'], exclude: ['a'] } }],
  ];
  for (const schema of schemas) {
    const runtime = init();
    await assert.rejects(runtime.load('fixture', v3Source({ methods: `async getSettings(){return ${JSON.stringify(schema)};},` })), undefined, JSON.stringify(schema));
  }
});

test('submitted filters validate options and preserve false, zero and empty values', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `async getFilters(){return [
    {type:'switch',key:'enabled',label:'Enabled',defaultValue:true},
    {type:'number',key:'count',label:'Count',defaultValue:2,min:0,max:9},
    {type:'text',key:'term',label:'Term',defaultValue:'default'},
    {type:'picker',key:'category',label:'Category',defaultValue:'a',options:[{label:'Alpha',value:'a'}]},
  ];},` }));
  const result = await runtime.call('plugin.search', { id: 'fixture', query: 'q', page: 1, filters: { enabled: false, count: 0, term: '', category: 'a' } });
  assert.deepEqual(JSON.parse(result.items[0].title).filters, { enabled: false, count: 0, term: '', category: 'a' });
  await assert.rejects(runtime.call('plugin.search', { id: 'fixture', query: 'q', page: 1, filters: { category: 'Alpha' } }), /value|option|filter/i);
});

test('autocomplete without a request handler is rejected instead of silently yielding no suggestions', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `async getFilters(){return [{type:'text',key:'title',label:'Title',defaultValue:'',autocomplete:true}];},` }));
  await assert.rejects(runtime.call('plugin.filterDefinitions', { id: 'fixture' }), /handler|autocomplete|filter.input/i);
});

test('invalid manifest, chapter content, details and numeric chapter pages reject at the runtime boundary', async () => {
  for (const manifest of [
    { baseUrl: 'file:///tmp/source' }, { lang: 'en' }, { defaultContentType: 'audio' },
    { contentWarning: 9 }, { assets: { icon: '../escape.png' } },
  ]) await assert.rejects(init().load('fixture', v3Source({ manifest })));

  for (const response of [
    { state: 'ready', html: '<p>ok</p>', contentType: 'audio' },
    { state: 'ready' },
    { state: 'checkpoint', message: ' ', noCache: true, noPrefetch: true },
    { state: 'checkpoint', message: 'Retry', noCache: false, noPrefetch: false },
  ]) {
    const runtime = init();
    await runtime.load('fixture', v3Source({ methods: `async chapter(){return ${JSON.stringify(response)};},` }));
    await assert.rejects(runtime.call('plugin.parseChapter', { id: 'fixture', path: '/c', work: '/w' }));
  }
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `async getChapterPage(){return {chapters:[]};},` }));
  for (const page of [0, -1, 1.1, '02', ' 2', null]) {
    await assert.rejects(runtime.call('plugin.parsePage', { id: 'fixture', path: '/w', page }), /page/i);
  }
});
