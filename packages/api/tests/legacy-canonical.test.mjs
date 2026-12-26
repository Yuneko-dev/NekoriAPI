import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import dayjs from 'dayjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { legacySource, v3Source } from './plugin-fixtures.mjs';
import { LegacyPagination } from '../src/adapters/legacy-pagination.ts';

const call = (runtime, method, args = {}) =>
  runtime.call(`plugin.${method}`, { id: 'legacy', ...args });
for (const version of [undefined, 1, 2]) {
  test(`legacy ${
    version ?? 'LNReader'
  } executes canonical operations and preserves provenance`, async () => {
    const runtime = init({ warn() {} });
    await runtime.load('legacy', legacySource(version));
    const metadata = await call(runtime, 'metadata');
    assert.equal(metadata.apiVersion, 3);
    assert.equal(metadata.sourceApiVersion, undefined);
    assert.equal(metadata.origin, undefined);
    assert.equal(metadata.version, '1');
    assert.equal(metadata.lang, undefined);
    assert.equal(metadata.assets, undefined);
    assert.equal(metadata.hostPermissions, undefined);
    const home = await call(runtime, 'homepageAction', {
      action: { type: 'latest' },
      page: 7,
    });
    assert.deepEqual(home, {
      items: [{ path: '//raw/#legacy', title: 'Legacy legacy' }],
      hasNextPage: true,
    });
    const search = await call(runtime, 'search', { query: 'opaque', page: 12 });
    assert.equal(search.items[0].path, '//raw/#legacy');
    const details = await call(runtime, 'details', {
      path: '//work//#identity',
    });
    assert.equal(details.path, '//work//#identity');
    assert.equal(details.title, 'Legacy legacy');
    assert.equal(details.layout, 'flat');
    assert.equal(details.totalPages, undefined);
    assert.equal(details.chapters[0].title, 'First');
    const chapter = await call(runtime, 'chapter', {
      path: '//c/#raw',
      work: details.path,
    });
    assert.deepEqual(chapter, {
      state: 'ready',
      contentType: 'novel',
      html: '<p>legacy</p>',
      noCache: false,
      noPrefetch: false,
    });
    await assert.rejects(
      call(runtime, 'chapter', { path: '//c/#raw' }),
      /raw work path/,
    );
    const filters = await call(runtime, 'filters');
    assert.deepEqual(filters.values, { title: 'default' });
    assert.equal(filters.definitions[0].type, 'text');
    assert.deepEqual(
      await call(runtime, 'filterSuggestions', {
        filterKey: 'optional',
        query: '',
      }),
      { suggestions: [] },
    );
  });
}

test('legacy omitted filters retain descriptor identity/getters while submitted values retain false and empty', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load(
    'legacy',
    `const original={title:{type:'Text',label:'Title',value:'default'},enabled:{type:'Switch',label:'Enabled',value:true}};
    module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',filters:original,
    popularNovels(page,options){if(options.filters===original) return [{path:'same',name:'Same'}];
      return [{path:'changed',name:JSON.stringify(options.filters)}];},parseNovel(){return {name:'Legacy',path:'w',chapters:[]}},parseChapter(){return '<p>x</p>'}};`,
  );
  assert.equal(
    (
      await call(runtime, 'homepageAction', {
        action: { type: 'popular' },
        page: 1,
      })
    ).items[0].path,
    'same',
  );
  const result = await call(runtime, 'homepageAction', {
    action: { type: 'popular' },
    page: 1,
    filters: { title: '', enabled: false },
  });
  const fields = JSON.parse(result.items[0].title);
  assert.equal(fields.title.value, '');
  assert.equal(fields.enabled.value, false);
});

test('legacy sentinels and duplicate choices are UI-safe without rewriting plugin descriptors', async () => {
  for (const version of [undefined, 1, 2]) {
    const runtime = init();
    const source = await runtime.load('legacy', `
      module.exports.default = {
        id:'legacy', name:'Legacy', version:'1', site:'https://example.org',
        ${version ? 'isNekoriPlugin:true,minApiVersion:' + version + ',' : ''}
        filters:{
          sort:{type:'Picker',value:'',options:['hot','new']},
          mode:{type:'Picker',value:'and',options:['any','yes','no']},
          tags:{type:'Checkbox',value:[],options:[{label:'First',value:'a'},'b','a']},
        },
        pluginSettings:{hidden:{type:'Switch',value:''}},
        popularNovels(page,{filters}) {
          return page === 1 ? [{path:'result',name:JSON.stringify(filters)}] : [];
        }
      };`);
    const { definitions, values } = await source.filters();
    assert.deepEqual(values, { sort: '', mode: 'and', tags: [] });
    assert.deepEqual(definitions[0].options.map(o => o.value), ['hot', 'new', '']);
    assert.deepEqual(definitions[1].options.map(o => o.value), ['any', 'yes', 'no', 'and']);
    assert.deepEqual(definitions[2].options, [
      { label: 'First', value: 'a' }, { label: 'b', value: 'b' },
    ]);
    const home = await source.homepageAction({ action: { type: 'popular' }, page: 1 });
    const original = JSON.parse(home.items[0].title);
    assert.equal(original.sort.value, '');
    assert.deepEqual(original.sort.options, ['hot', 'new']);
    assert.equal(original.tags.options.length, 3);
    const search = filters => source.search({ query: '', page: 1, filters });
    assert.deepEqual(JSON.parse((await search(values)).items[0].title), original);
    await assert.rejects(search({ ...values, mode: 'unknown' }), /Unknown option value/);
    assert.deepEqual((await source.settings()).values, { hidden: false });
    await source.settingSet({ storageKey: 'hidden', value: true });
    assert.deepEqual((await source.settings()).values, { hidden: true });
    await assert.rejects(source.settingSet({ storageKey: 'hidden', value: '' }), /boolean/);
  }
});

test('legacy settings are canonical and validated writes preserve the original raw storage key', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load(
    'legacy',
    `const {storage}=require('@libs/storage');
    module.exports.default={id:'legacy',name:'Legacy',version:'not-semver',site:'https://example.org',
    get pluginSettings(){return {mirror:{type:'Switch',label:'Mirror',value:storage.get('mirror')??false},text:{label:'Text',value:''}}},
    popularNovels(){return []},parseNovel(path){return {path,name:'Legacy',chapters:[]}},parseChapter(){return '<p>x</p>'}};`,
  );
  assert.deepEqual((await call(runtime, 'settings')).values, {
    mirror: false,
    text: '',
  });
  await call(runtime, 'settingSet', { storageKey: 'mirror', value: true });
  assert.equal(storage.module('legacy').storage.get('mirror'), true);
  assert.equal(
    storage.module('legacy').storage.get('__nekori_api_v3_settings'),
    undefined,
  );
  assert.equal((await call(runtime, 'settings')).values.mirror, true);
  await assert.rejects(
    call(runtime, 'settingSet', { storageKey: 'missing', value: true }),
    /Unknown setting/,
  );
  await assert.rejects(
    call(runtime, 'settingSet', { storageKey: 'mirror', value: 'false' }),
    /value|boolean/i,
  );
});

test('legacy details retain opaque dates and paged source hints separately from volume labels', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load(
    'legacy',
    `module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',
    isNekoriPlugin:true,minApiVersion:2,popularNovels(){return []},
    parseNovel(path){return {path,name:'Book',totalPages:12,description:'Summary',genre:'A, B',altNames:'One;Two',chapters:[{path:'c',name:'Chapter',page:'7',releaseTime:'yesterday'}]}},
    parsePage(path,page){return {chapters:[{path:'c'+page,name:'Chapter',releaseTime:'2026-01-01'}]}},
    parseChapter(){return {state:'checkpoint',type:'video',html:'',noCache:true,noPrefetch:true}}};`,
  );
  const details = await call(runtime, 'details', { path: '//opaque//#work' });
  assert.equal(details.layout, 'paged');
  assert.equal(details.totalPages, 12);
  assert.equal(details.summary, 'Summary');
  assert.deepEqual(details.genres, ['A', 'B']);
  assert.deepEqual(details.alternativeNames, ['One', 'Two']);
  assert.deepEqual(details.chapters, [
    {
      path: 'c1',
      title: 'Chapter',
      releasedAt: dayjs('2026-01-01').toISOString(),
    },
  ]);
  const cached = await call(runtime, 'getChapterPage', {
    path: details.path,
    page: 7,
  });
  assert.deepEqual(cached.chapters, [{ path: 'c', title: 'Chapter', releaseLabel: 'yesterday' }]);
  const page = await call(runtime, 'getChapterPage', {
    path: details.path,
    page: 11,
  });
  assert.equal(page.chapters[0].path, 'c11');
  assert.equal(page.chapters[0].releasedAt, dayjs('2026-01-01').toISOString());
  const chapter = await call(runtime, 'chapter', {
    path: 'c',
    work: details.path,
  });
  assert.equal(chapter.message, 'Chapter requires interaction');
  assert.equal(chapter.html, '');
  assert.equal(chapter.noCache, true);
});

test('legacy short-page probing uses exact operation/payload cache, full-page and empty stop rules', async () => {
  const pagination = new LegacyPagination();
  const requests = [];
  const request = async page => {
    requests.push(page);
    return page < 3 ? [{ path: 'p' + page, name: 'Page ' + page }] : [];
  };
  assert.equal(
    (await pagination.page('popular', { filter: 'a' }, 1, request)).hasNextPage,
    true,
  );
  assert.deepEqual(requests, [1, 2]);
  assert.equal(
    (await pagination.page('popular', { filter: 'a' }, 2, request)).hasNextPage,
    false,
  );
  assert.deepEqual(requests, [1, 2, 3]);
  await pagination.page('search', { filter: 'a' }, 2, request);
  await pagination.page('popular', { filter: 'b' }, 2, request);
  assert.deepEqual(requests, [1, 2, 3, 2, 3, 2, 3]);
  let fullCalls = 0;
  const full = await pagination.page('full', {}, 1, async () => {
    fullCalls++;
    return Array.from({ length: 20 }, (_, i) => ({
      path: String(i),
      name: 'N',
    }));
  });
  assert.equal(full.hasNextPage, true);
  assert.equal(fullCalls, 1);
  let emptyCalls = 0;
  assert.equal(
    (
      await pagination.page('empty', {}, 1, async () => {
        emptyCalls++;
        return [];
      })
    ).hasNextPage,
    false,
  );
  assert.equal(emptyCalls, 1);
});

test('legacy probes conservatively survive errors and malformed results but cancellation propagates', async () => {
  for (const next of [
    () => {
      throw new Error('offline');
    },
    () => [{ name: 'No identity' }],
  ]) {
    const pagination = new LegacyPagination();
    assert.equal(
      (
        await pagination.page('p', {}, 1, async page =>
          page === 1 ? [{ path: 'p', name: 'P' }] : next(),
        )
      ).hasNextPage,
      true,
    );
  }
  await assert.rejects(
    new LegacyPagination().page('p', {}, 1, async page => {
      if (page === 1) return [{ path: 'p', name: 'P' }];
      throw new DOMException('cancelled', 'AbortError');
    }),
    { name: 'AbortError' },
  );
});

test('legacy settings never borrow a same-named value from the authored V3 collection', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load(
    'legacy',
    `const {storage}=require('@libs/storage');storage.set('__nekori_api_v3_settings',{mirror:true});
    module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',
    pluginSettings:{mirror:{type:'Switch',label:'Mirror',value:false}},popularNovels(){return []},
    parseNovel(path){return {path,name:'Legacy',chapters:[]}},parseChapter(){return '<p>x</p>'}};`,
  );
  assert.equal((await call(runtime, 'settings')).values.mirror, false);
  assert.deepEqual(
    storage.module('legacy').storage.get('__nekori_api_v3_settings'),
    { mirror: true },
  );
});

test('legacy browse probe cache expires after sixty seconds', async () => {
  const original = Date.now;
  let now = 100_000;
  Date.now = () => now;
  try {
    const pagination = new LegacyPagination();
    let count = 0;
    const request = async page => {
      count++;
      return [{ path: String(page), name: 'Page' }];
    };
    await pagination.page('p', {}, 1, request);
    assert.equal(count, 2);
    now += 60_001;
    await pagination.page('p', {}, 2, request);
    assert.equal(count, 4);
  } finally {
    Date.now = original;
  }
});

test('legacy submitted canonical exclusion filters become the original wrapped plugin payload', async () => {
  const storage = createMemoryStorage();
  const runtime = init({ storage });
  await runtime.load(
    'legacy',
    `module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',
    filters:{genres:{type:'XCheckbox',label:'Genres',value:{include:[]},options:[{label:'A',value:'a'}]}},
    popularNovels(page,options){return [{path:'p',name:JSON.stringify(options.filters.genres.value)}]},
    parseNovel(path){return {path,name:'Legacy',chapters:[]}},parseChapter(){return '<p>x</p>'}};`,
  );
  const page = await call(runtime, 'homepageAction', {
    action: { type: 'popular' },
    page: 1,
    filters: { genres: { include: ['a'], exclude: [] } },
  });
  assert.deepEqual(JSON.parse(page.items[0].title), {
    include: ['a'],
    exclude: [],
  });
});

test('V3 and legacy filters retain grouped option keys, order and include/exclude selections', async () => {
  const options = [
    { label: 'Action', value: '1' },
    { label: 'Adapted to Anime', value: '49' },
    { label: 'Adventure', value: '2' },
  ];
  const defaults = { tags: [], genres: { include: [], exclude: [] } };
  const choices = [
    { key: 'tags', type: 'checkbox', label: 'Tags', options, defaultValue: defaults.tags },
    { key: 'genres', type: 'xcheckbox', label: 'Thể loại', options, defaultValue: defaults.genres },
  ];
  const selected = { tags: ['2'], genres: { include: ['49'], exclude: ['1'] } };
  const runtime = init();
  // A layout group preserves child definitions, but adds no key to search values.
  const definitions = [{ type: 'group', label: 'Filters', children: choices }];
  const source = await runtime.load('fixture', v3Source({
    methods: `async getFilters() { return ${JSON.stringify(definitions)}; },`,
  }));
  assert.deepEqual(await source.filters(), { definitions, values: defaults });
  const page = await source.search({ query: 'book', page: 1, filters: selected });
  assert.deepEqual(JSON.parse(page.items[0].title).filters, selected);

  for (const version of [undefined, 1, 2]) {
    const legacy = init();
    await legacy.load('legacy', `module.exports.default = {
      id: 'legacy', name: 'Legacy', version: '1', site: 'https://example.org',
      ${version ? 'isNekoriPlugin:true,minApiVersion:' + version + ',' : ''}
      filters: {
        tags: { type: 'Checkbox', label: 'Tags', options: ${JSON.stringify(options)}, value: [] },
        genres: { type: 'XCheckbox', label: 'Thể loại', options: ${JSON.stringify(options)}, value: { include: [] } },
      },
      popularNovels(page, { filters }) {
        return page === 1 ? [{ path: 'book', name: JSON.stringify(filters) }] : [];
      }
    };`);
    assert.deepEqual(await call(legacy, 'filters'), { definitions: choices, values: defaults });
    const result = await call(legacy, 'search', { query: '', page: 1, filters: selected });
    assert.deepEqual(JSON.parse(result.items[0].title), {
      tags: { type: 'Checkbox', label: 'Tags', options, value: selected.tags },
      genres: { type: 'XCheckbox', label: 'Thể loại', options, value: selected.genres },
    });
  }
});

test('legacy plugins remain exempt from V3 cross-tier content-type rejection', async () => {
  const runtime = init({ warn() {} });
  await runtime.load(
    'lnreader-video',
    `module.exports.default = {
      id: 'lnreader-video', name: 'LNReader Video', version: '1', site: 'https://example.org',
      popularNovels() { return [{ path: '/w', name: 'Work', contentType: 'image' }]; },
      parseNovel(path) { return { path, name: 'Work', contentType: 'mixed', chapters: [{ path: '/c', name: 'Ep 1', contentType: 'novel' }] }; },
      parseChapter() { return '<meta name="lnreader-chapter-type" content="video"><p>Player</p>'; },
    };`,
  );
  const lnHome = await runtime.call('plugin.homepageAction', {
    id: 'lnreader-video',
    action: { type: 'popular' },
    page: 1,
  });
  assert.equal(lnHome.items[0].contentType, 'image');
  const lnDetails = await runtime.call('plugin.details', {
    id: 'lnreader-video',
    path: '/w',
  });
  assert.equal(lnDetails.contentType, 'mixed');
  assert.equal(lnDetails.chapters[0].contentType, 'novel');
  const lnChapter = await runtime.call('plugin.chapter', {
    id: 'lnreader-video',
    path: '/c',
    work: '/w',
  });
  assert.equal(lnChapter.contentType, 'novel');
  assert.equal(lnChapter.noCache, false);
  assert.equal(lnChapter.noPrefetch, false);

  await runtime.load(
    'nekori-v2-video',
    `module.exports.default = {
      id: 'nekori-v2-video', name: 'Nekori V2', version: '1', site: 'https://example.org',
      isNekoriPlugin: true, minApiVersion: 2,
      popularNovels() { return []; },
      parseNovel(path) { return { path, name: 'Work', chapters: [{ path: '/c', name: 'Ep 1' }] }; },
      parseChapter() { return { state: 'checkpoint', type: 'video', html: '<p>Challenge</p>', noCache: true, noPrefetch: true }; },
    };`,
  );
  const v2Chapter = await runtime.call('plugin.chapter', {
    id: 'nekori-v2-video',
    path: '/c',
    work: '/w',
  });
  assert.equal(v2Chapter.state, 'checkpoint');
  assert.equal(v2Chapter.contentType, 'video');
});

test('legacy details keep valid 0-5 ratings and omit out-of-range or non-numeric ratings', async () => {
  const cases = [
    ['five-scale', '4.2', 4.2],
    ['zero', '0', 0],
    ['five-max', '5', 5],
    ['over-five', '9.8', undefined],
    ['ten-max', '10', undefined],
    ['over-ten', '12', undefined],
    ['negative', '-1', undefined],
    ['nan', 'NaN', undefined],
    ['infinity', 'Infinity', undefined],
    ['null', 'null', undefined],
    ['string', '"4.5"', undefined],
    ['undefined', 'undefined', undefined],
  ];
  for (const [label, expr, expected] of cases) {
    const runtime = init();
    await runtime.load(
      'legacy',
      `module.exports.default = {
        id: 'legacy', name: 'Legacy', version: '1', site: 'https://example.org',
        popularNovels() { return []; },
        parseNovel(path) { return { path, name: 'Book', rating: ${expr}, chapters: [] }; },
        parseChapter() { return '<p>ok</p>'; },
      };`,
    );
    const details = await call(runtime, 'details', { path: '/book' });
    if (expected === undefined) {
      assert.equal('ratingOutOfFive' in details, false, label);
    } else {
      assert.equal(details.ratingOutOfFive, expected, label);
    }
  }
});

test('host settings reset deletes only declared legacy settings and preserves unrelated storage', async () => {
  const storage = createMemoryStorage(), runtime = init({ storage });
  await runtime.load('legacy', `
    const {storage}=require('@libs/storage');
    module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',
      get pluginSettings(){return {
        mirror:{type:'Switch',label:'Mirror',value:storage.get('mirror')??false},
        text:{type:'Text',label:'Text',value:storage.get('text')??'default'},
      }},popularNovels(){return []},parseNovel(path){return {path,name:'Legacy',chapters:[]}},parseChapter(){return '<p>x</p>'}};
  `);
  await call(runtime, 'settingSet', { storageKey: 'mirror', value: true });
  await call(runtime, 'settingSet', { storageKey: 'text', value: 'saved' });
  const raw = storage.module('legacy').storage;
  raw.set('unrelated', { retained: true });
  raw.set('__nekori_api_v3_settings', { other: 'retained' });
  await storage.flush('legacy');
  assert.equal(await runtime.call('host.settingsReset', { id: 'legacy' }), null);
  assert.equal(raw.get('mirror'), undefined);
  assert.equal(raw.get('text'), undefined);
  assert.deepEqual(raw.get('unrelated'), { retained: true });
  assert.deepEqual(raw.get('__nekori_api_v3_settings'), { other: 'retained' });
  assert.deepEqual((await call(runtime, 'settings')).values, { mirror: false, text: 'default' });
});
