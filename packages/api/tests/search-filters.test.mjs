import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('keyword search stays simple; filter-only and combined search receive validated values', async () => {
  const runtime = init();
  const source = await runtime.load('fixture', v3Source({
    methods: `
      async getFilters() {
        return [
          {type:'text', key:'author', label:'Author', defaultValue:''},
          {type:'switch', key:'active', label:'Active', defaultValue:true},
        ];
      },
      search({query, filters, page}) {
        return {items:[{
          path: Object.keys(filters).length ? '/advanced' : '/simple',
          title: JSON.stringify({query, filters, page})
        }], hasNextPage:false};
      },
    `,
  }));
  const simple = (await source.search({query:'novel',page:1})).items[0];
  assert.equal(simple.path, '/simple');
  assert.deepEqual(JSON.parse(simple.title), {query:'novel', filters:{}, page:1});
  for (const query of ['', ' O’Brien /# ']) {
    const result = await runtime.call('plugin.search', {
      id:'fixture', query, page:3, filters:{active:false},
    });
    assert.equal(result.items[0].path, '/advanced');
    assert.deepEqual(JSON.parse(result.items[0].title), {
      query, filters:{author:'',active:false}, page:3,
    });
  }
  const home = await source.homepageAction({action:{type:'popular'}, page:1});
  assert.deepEqual(JSON.parse(home.items[0].title).filters, {author:'',active:true});
});

test('an unavailable dynamic filter schema cannot block a plain keyword search', async () => {
  const source = await init().load('fixture', v3Source({
    methods: "async getFilters(){ throw new Error('filter schema offline'); },",
  }));
  assert.equal((await source.search({query:'novel',page:1})).items.length, 1);
  await assert.rejects(source.search({query:'',page:1,filters:{}}), /schema offline/);
});

test('an unfiltered V3 homepage survives an offline filter endpoint, not invalid input or cancellation', async () => {
  const home = { action: { type: 'popular' }, page: 1 };
  const load = methods => init().load('fixture', v3Source({ methods }));
  const offline = await load("async getFilters(){ throw new Error('schema offline'); },");
  const item = (await offline.homepageAction(home)).items[0];
  assert.deepEqual(JSON.parse(item.title).filters, {});
  await assert.rejects(offline.homepageAction({ ...home, filters: {} }), /schema offline/);
  await assert.rejects(offline.filters(), /schema offline/);
  const cancelled = await load("getFilters(){ throw Object.assign(new Error('cancelled'), {name:'AbortError'}); },");
  await assert.rejects(cancelled.homepageAction(home), /cancelled/);
  const invalid = await load("getFilters(){ return [{type:'picker',key:'tag',label:'Tag',options:[],defaultValue:''}]; },");
  await assert.rejects(invalid.homepageAction(home), /Unknown option value/);
  const valid = await load("getFilters(){ return [{type:'switch',key:'flag',label:'Flag',defaultValue:false}]; },");
  await assert.rejects(valid.homepageAction({ ...home, filters: { flag: '' } }), /boolean/);
});

test('legacy filter-only searches dispatch popularNovels even without searchNovels', async () => {
  for (const version of [undefined, 1, 2]) {
    const source = await init().load('legacy', `
      module.exports.default = {
        id:'legacy', version:'1', name:'Legacy', site:'https://legacy.invalid',
        ${version ? 'isNekoriPlugin:true,minApiVersion:' + version + ',' : ''}
        filters:{author:{type:'Text',label:'Author',value:'default'}},
        popularNovels(page, options) {
          if (page !== 3) return [];
          return [{path:'/popular', name:JSON.stringify(options)}];
        },
        ${version ? "searchNovels(query,page){return page === 1 ? [{path:'/keyword',name:query}] : [];}" : ''}
      };
    `);
    const filters = {author:'actual'};
    const result = await source.search({query:'',page:3,filters});
    assert.equal(result.items[0].path, '/popular');
    assert.deepEqual(JSON.parse(result.items[0].title), {
      showLatestNovels:false, filters:{author:{type:'Text',label:'Author',value:'actual'}},
    });
    if (version) {
      const page = await source.search({query:'word',page:1,filters});
      assert.equal(page.items[0].path, '/keyword');
      assert.equal(page.items[0].title, 'word');
    } else {
      await assert.rejects(source.search({query:'word',page:1}), /does not implement search/);
    }
  }
});
