import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import * as api from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { legacySource, v3Source } from './plugin-fixtures.mjs';

const handleKeys = [
  'metadata',
  'homepage',
  'homepageAction',
  'search',
  'details',
  'getChapterPage',
  'chapter',
  'filters',
  'settings',
  'settingSet',
  'filterSuggestions',
  'resolveUrl',
].sort();
const forbidden = [
  'popularNovels',
  'searchNovels',
  'parseNovel',
  'parsePage',
  'parseChapter',
  'storageGet',
  'storageSet',
  'webStorageSet',
  'eval',
  'settingsDefinitions',
  'filterDefinitions',
  'settingsReset',
];
const metadataKeys = [
  'apiVersion',
  'isLNReader',
  'id',
  'name',
  'version',
  'lang',
  'baseUrl',
  'defaultContentType',
  'contentWarning',
  'imageRequestInit',
  'hostPermissions',
];
for (const format of [undefined, 1, 2, 3])
  test(`all public source access is V3-only for authored format ${
    format ?? 'LNReader'
  }`, async () => {
    const runtime = init({ warn() {} }),
      id = format === 3 ? 'fixture' : 'legacy';
    const source = await runtime.load(
      id,
      format === 3 ? v3Source() : legacySource(format),
    );
    assert.deepEqual(Object.keys(source).sort(), handleKeys);
    assert.deepEqual(Reflect.ownKeys(source).sort(), handleKeys);
    assert.equal(runtime.get(id), source);
    assert.equal(Object.isFrozen(source), true);
    assert.equal(Object.isFrozen(source.metadata), true);
    assert.equal(source.metadata.apiVersion, 3);
    for (const name of handleKeys.filter(name => name !== 'metadata')) {
      assert.equal(typeof source[name], 'function', name);
      assert.equal(Object.isFrozen(source[name]), true, name);
      assert.throws(() => {
        source[name].raw = {};
      }, TypeError);
      assert.throws(() => {
        source[name] = () => ({});
      }, TypeError);
    }
    for (const name of Object.keys(source.metadata))
      assert.ok(metadataKeys.includes(name) || name === 'assets', name);
    for (const name of [
      'origin',
      'sourceApiVersion',
      'isNekoriPlugin',
      'minApiVersion',
      'site',
      'contentType',
      'raw',
      'adapter',
      'facade',
      'key',
      'evaluate',
    ]) {
      assert.equal(name in source, false, name);
      assert.equal(name in source.metadata, false, name);
    }
    assert.equal('evaluate' in runtime, false);
    assert.equal('resolveUrl' in runtime, false);
    for (const method of forbidden) {
      assert.equal(method in source, false);
      assert.equal(runtime.methods.includes(`plugin.${method}`), false);
      await assert.rejects(
        runtime.call(`plugin.${method}`, { id }),
        /Unsupported runtime method/,
      );
    }
    const metadata = await runtime.call('plugin.metadata', { id });
    assert.deepEqual(metadata, source.metadata);
    const details = await source.details({ path: '//work//#raw' });
    assert.equal(details.path, '//work//#raw');
    assert.equal('compatibility' in details, false);
    for (const chapter of details.chapters) {
      assert.equal('compatibility' in chapter, false);
      assert.equal('name' in chapter, false);
    }
    await assert.rejects(
      source.resolveUrl({ path: '/p', isNovel: true }),
      /kind/,
    );
  });
test('an unmarked legacy bundle using the Nekori SDK is not an LNReader source', async () => {
  const code = "require('@nekori/plugin');\n" + legacySource();
  const source = await init({ warn() {} }).load('legacy', code);
  assert.equal(source.metadata.isLNReader, false);
});

test('the root exports and RPC allowlist contain only the frozen canonical contract', () => {
  assert.deepEqual(
    Object.keys(api).sort(),
    [
      'NEKORI_API_VERSION',
      'default',
      'init',
      'normalizeCatalog',
      'normalizeCatalogMetadata',
      'normalizeThumbnailAspectRatio',
    ].sort(),
  );
  const runtime = init();
  assert.deepEqual(runtime.methods, [
    ...[
      'load',
      'unload',
      'metadata',
      'homepage',
      'homepageAction',
      'search',
      'details',
      'getChapterPage',
      'chapter',
      'filters',
      'settings',
      'settingSet',
      'filterSuggestions',
      'resolveUrl',
    ].map(name => 'plugin.' + name),
    'host.capabilities',
    'host.documentStorageSet',
    'host.sessionBegin',
    'host.sessionEnd',
    'host.activationCommit',
    'host.settingsExport',
    'host.settingsRestore',
    'host.settingsReset',
    'pluginCatalog.normalize',
    'pluginCatalog.normalizeMetadata',
  ]);
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(Object.isFrozen(runtime.methods), true);
  assert.throws(() => runtime.methods.push('plugin.eval'), TypeError);
});
test('canonical filter inputs do not accept public legacy descriptor wrappers for any source format', async () => {
  for (const format of [undefined, 1, 2, 3]) {
    const id = format === 3 ? 'fixture' : 'legacy';
    const runtime = init({ warn() {} });
    const source = await runtime.load(
      id,
      format === 3
        ? v3Source({
            methods: `async getFilters(){return [{type:'text',key:'title',label:'Title',defaultValue:''}]},`,
          })
        : legacySource(format),
    );
    const input = {
      action: { type: 'popular' },
      page: 1,
      filters: { title: { type: 'Text', value: 'legacy' } },
    };
    await assert.rejects(
      source.homepageAction(input),
      /exclusions|input|value/i,
    );
    await assert.rejects(
      runtime.call('plugin.homepageAction', { id, ...input }),
      /exclusions|input|value/i,
    );
  }
});
test('frozen handles cannot invoke a replaced or removed source key', async () => {
  const runtime = init();
  const old = await runtime.load('fixture', v3Source());
  await runtime.load('fixture', v3Source({ manifest: { version: '3.0.1' } }));
  await assert.rejects(old.homepage(), /replaced/);
  const current = runtime.get('fixture');
  await runtime.remove('fixture');
  await assert.rejects(current.homepage(), /not loaded/);
});
test('generic document storage capability stays outside source identity', async () => {
  const storage = createMemoryStorage();
  let snapshot;
  const runtime = init({
    storage: {
      ...storage,
      setWebStorage: async (key, local, session) => {
        snapshot = { key, local, session };
      },
    },
    warn() {},
  });
  await runtime.load(
    'legacy',
    legacySource().replace(
      "id='legacy';",
      "id='legacy';webStorageUtilized=true;",
    ),
  );
  assert.deepEqual(await runtime.call('host.capabilities', { id: 'legacy' }), {
    documentStorage: true,
    requestPolicy: { version: 1, rules: [
      { scheme: 'https', host: 'legacy.example', port: '443', subdomains: false },
    ] },
  });
  await runtime.call('host.documentStorageSet', {
    id: 'legacy',
    localStorage: { token: 'value' },
    sessionStorage: { session: 'value' },
  });
  assert.deepEqual(snapshot, {
    key: 'legacy',
    local: { token: 'value' },
    session: { session: 'value' },
  });
  await runtime.load('fixture', v3Source());
  assert.deepEqual(await runtime.call('host.capabilities', { id: 'fixture' }), {
    documentStorage: false,
    requestPolicy: { version: 1, rules: [
      { scheme: 'https', host: 'example.org', port: null, subdomains: false },
    ] },
  });
  await assert.rejects(
    runtime.call('host.documentStorageSet', { id: 'fixture' }),
    /does not support document storage/,
  );
  assert.equal('webStorageUtilized' in runtime.get('legacy').metadata, false);
});
test('private legacy page groups expose display labels without leaking source page hints', async () => {
  const runtime = init();
  await runtime.load(
    'paged',
    `module.exports.default={id:'paged',name:'Paged',version:'1',site:'https://example.org',
    popularNovels(){return []},parseNovel(path){return {path,name:'Paged',totalPages:3,chapters:[
      {path:'//p3//#raw',name:'Three',page:'3',releaseTime:'3 days ago'},
      {path:'//p1//#raw',name:'One'}, {path:'//p2//#raw',name:'Two',page:'2'}]}},
    parsePage(path,page){throw new Error('private cache was missed '+page)},parseChapter(){return '<p>Chapter</p>'}};`,
  );
  const source = runtime.get('paged');
  const details = await source.details({ path: '//work/#raw' });
  assert.deepEqual(details.chapters, [{ path: '//p1//#raw', title: 'One' }]);
  assert.deepEqual(
    (await source.getChapterPage({ path: details.path, page: 3 })).chapters,
    [{ path: '//p3//#raw', title: 'Three', releaseLabel: '3 days ago' }],
  );
  assert.deepEqual(
    (await source.getChapterPage({ path: details.path, page: 2 })).chapters,
    [{ path: '//p2//#raw', title: 'Two' }],
  );
});
test('legacy missing checkpoint message becomes a strict canonical message while HTML stays intact', async () => {
  const runtime = init({ warn() {} });
  await runtime.load(
    'legacy',
    legacySource(2).replace(
      "{state:'ready',type:'novel',html:'<p>'+this.id+'</p>'}",
      "{state:'checkpoint',type:'video',html:'<p>Interact &amp;lt;</p>'}",
    ),
  );
  assert.deepEqual(
    await runtime.get('legacy').chapter({ path: 'c', work: 'w' }),
    {
      state: 'checkpoint',
      contentType: 'video',
      html: '<p>Interact &amp;lt;</p>',
      message: 'Chapter requires interaction',
      noCache: true,
      noPrefetch: true,
    },
  );
});

test('authored extras cannot cross any canonical response or nested metadata/schema boundary', async () => {
  let authored;
  const runtime = init({
    modules: {
      '@fixture/capture': {
        save: value => {
          authored = value;
        },
      },
    },
  });
  await runtime.load(
    'fixture',
    v3Source({
      manifest: {
        assets: { icon: 'icon.png', site: 'hidden' },
        imageRequestInit: { headers: { 'X-Test': 'original' }, site: 'hidden' },
      },
      methods: `
    async renderHomepage(){return [{type:'popular',site:'hidden'}]},
    async getSettings(){return [{type:'group',label:'Group',site:'hidden',children:[{type:'picker',key:'pick',label:'Pick',defaultValue:'a',site:'hidden',options:[{label:'A',value:'a',compatibility:{hidden:true}}]}]}]},
    async getFilters(){return [{type:'text',key:'title',label:'Title',defaultValue:'',site:'hidden'}]},
    async search(){return {items:[{path:'p',title:'Work',site:'hidden',compatibility:{hidden:true}}],hasNextPage:false,origin:'hidden'}},
    async details({path}){return {path,title:'Work',layout:'paged',totalPages:2,site:'hidden',compatibility:{hidden:true},authors:['Author'],chapters:[{path:'c',title:'Chapter',name:'hidden',page:'2',compatibility:{hidden:true}}]}},
    async getChapterPage(){return {chapters:[{path:'c',title:'Chapter',page:'2',site:'hidden'}],origin:'hidden'}},
    async chapter(){return {state:'ready',html:'<p>Body</p>',site:'hidden',type:'video',compatibility:{hidden:true}}},
  `,
    }),
  );
  const source = runtime.get('fixture');
  assert.deepEqual(Object.keys(source.metadata.assets), ['icon']);
  assert.deepEqual(Object.keys(source.metadata.imageRequestInit), ['headers']);
  assert.equal(Object.isFrozen(source.metadata.assets), true);
  assert.equal(Object.isFrozen(source.metadata.imageRequestInit.headers), true);
  assert.throws(() => {
    source.metadata.imageRequestInit.headers['X-Test'] = 'changed';
  }, TypeError);
  assert.deepEqual(await source.homepage(), [{ type: 'popular' }]);
  assert.deepEqual(await source.search({ query: 'q', page: 1 }), {
    items: [{ path: 'p', title: 'Work' }],
    hasNextPage: false,
  });
  assert.deepEqual(await source.details({ path: 'w' }), {
    path: 'w',
    title: 'Work',
    layout: 'paged',
    totalPages: 2,
    authors: ['Author'],
    chapters: [{ path: 'c', title: 'Chapter' }],
  });
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 2 }), {
    chapters: [{ path: 'c', title: 'Chapter' }],
  });
  assert.deepEqual(await source.chapter({ path: 'c', work: 'w' }), {
    state: 'ready',
    html: '<p>Body</p>',
    contentType: 'novel',
    noCache: false,
    noPrefetch: false,
  });
  assert.deepEqual(await source.settings(), {
    definitions: [
      {
        type: 'group',
        label: 'Group',
        children: [
          {
            type: 'picker',
            key: 'pick',
            label: 'Pick',
            defaultValue: 'a',
            options: [{ label: 'A', value: 'a' }],
          },
        ],
      },
    ],
    values: { pick: 'a' },
  });
  assert.deepEqual(await source.filters(), {
    definitions: [
      { type: 'text', key: 'title', label: 'Title', defaultValue: '' },
    ],
    values: { title: '' },
  });
});

test('homepageAction pages and nested works are projected for both handles and RPC', async () => {
  const runtime = init();
  const source = await runtime.load(
    'fixture',
    v3Source({
      manifest: { defaultContentType: 'mixed' },
      browse: `
    return {items:[{path:'//work//#raw',title:'Work',contentType:'image',site:'hidden',compatibility:{raw:ctx}}],hasNextPage:false,totalPages:2,sourcePage:page,raw:ctx};
  `,
    }),
  );
  const expected = {
    items: [{ path: '//work//#raw', title: 'Work', contentType: 'image' }],
    hasNextPage: false,
    totalPages: 2,
  };
  assert.deepEqual(
    await source.homepageAction({ action: { type: 'popular' }, page: 2 }),
    expected,
  );
  assert.deepEqual(
    await runtime.call('plugin.homepageAction', {
      id: 'fixture',
      action: { type: 'popular' },
      page: 2,
    }),
    expected,
  );
});

test('only fields belonging to each schema variant can cross the nested boundary', async () => {
  const runtime = init();
  const source = await runtime.load(
    'fixture',
    v3Source({
      methods: `
    async getSettings(){return [{type:'group',label:'Settings',raw:{secret:true},children:[
      {type:'separator',options:[{label:{secret:true},value:{secret:true}}]},
      {type:'text',key:'text',label:'Text',defaultValue:'',min:{secret:true},options:[{label:{secret:true},value:{secret:true}}],autocomplete:false,persistence:'persistent',requiresRestart:true},
      {type:'number',key:'number',label:'Number',defaultValue:0,min:0,max:10,step:1,requiresRestart:false,options:[{label:{secret:true},value:{secret:true}}]},
      {type:'xcheckbox',key:'exclusions',label:'Exclusions',defaultValue:{include:['a'],exclude:[]},options:[{label:'A',value:'a',site:'hidden'}],min:{secret:true}},
    ]}]},
    async getFilters(){return [{type:'text',key:'query',label:'Query',defaultValue:'',autocomplete:true,min:{secret:true}}]},
  `,
      registration: `events.handle(NekoriEvents.InputAutocomplete,()=>[{label:'Suggestion',value:'',site:'hidden',compatibility:{raw:true}}]);`,
    }),
  );
  assert.deepEqual(await source.settings(), {
    definitions: [
      {
        type: 'group',
        label: 'Settings',
        children: [
          { type: 'separator' },
          {
            type: 'text',
            key: 'text',
            label: 'Text',
            defaultValue: '',
            autocomplete: false,
            persistence: 'persistent',
            requiresRestart: true,
          },
          {
            type: 'number',
            key: 'number',
            label: 'Number',
            defaultValue: 0,
            min: 0,
            max: 10,
            step: 1,
            requiresRestart: false,
          },
          {
            type: 'xcheckbox',
            key: 'exclusions',
            label: 'Exclusions',
            defaultValue: { include: ['a'], exclude: [] },
            options: [{ label: 'A', value: 'a' }],
          },
        ],
      },
    ],
    values: {
      text: '',
      number: 0,
      exclusions: { include: ['a'], exclude: [] },
    },
  });
  assert.deepEqual(await source.filters(), {
    definitions: [
      {
        type: 'text',
        key: 'query',
        label: 'Query',
        defaultValue: '',
        autocomplete: true,
      },
    ],
    values: { query: '' },
  });
  assert.deepEqual(
    await source.filterSuggestions({ filterKey: 'query', query: '' }),
    { suggestions: [{ label: 'Suggestion', value: '' }] },
  );
});

test('legacy paged conversion uses the original frozen private-field receiver and fetches absent page one', async () => {
  const calls = [];
  const runtime = init({
    modules: { '@fixture/probe': { note: (...value) => calls.push(value) } },
  });
  const source = await runtime.load(
    'private',
    `
    const {note}=require('@fixture/probe');
    class Plugin {
      #id='private'; #name='Private book';
      get id(){return this.#id} get name(){return this.#name} get version(){return 'historical build'}
      get lang(){return 'historical language'} get site(){return 'legacy:opaque-base'}
      get contentWarning(){return 1} get contentType(){return 'novel'}
      get imageRequestInit(){return {headers:{'X-Private':this.#id}}}
      get cycle(){return this}
      get filters(){return {query:{type:'Text',value:this.#name}}}
      popularNovels(page){note('browse',this.#id,page);return []}
      parseNovel(path){note('details',this.#id,path);return {path,name:this.#name,totalPages:7,chapters:[{path:'//chapter7//#raw',name:this.#name+' 7',page:'7'}]}}
      parsePage(path,page){note('page',this.#id,path,page);return {chapters:[{path:'//chapter'+page+'//#raw',name:this.#name+' '+page}]}}
      parseChapter(path){return '<p>'+this.#name+path+'</p>'}
      resolveUrl(path,isNovel){return this.#id+'|'+path+'|'+isNovel}
    }
    module.exports.default=Object.freeze(new Plugin());
  `,
  );
  assert.equal(source.metadata.version, 'historical build');
  assert.equal(source.metadata.lang, 'historical language');
  assert.equal(source.metadata.baseUrl, 'legacy:opaque-base');
  const details = await source.details({ path: '//work//#raw' });
  assert.deepEqual(details, {
    path: '//work//#raw',
    title: 'Private book',
    layout: 'paged',
    totalPages: 7,
    chapters: [{ path: '//chapter1//#raw', title: 'Private book 1' }],
  });
  assert.deepEqual(
    await source.getChapterPage({ path: details.path, page: 7 }),
    { chapters: [{ path: '//chapter7//#raw', title: 'Private book 7' }] },
  );
  assert.deepEqual(
    await source.getChapterPage({ path: details.path, page: 1 }),
    { chapters: details.chapters },
  );
  assert.deepEqual(calls, [
    ['details', 'private', '//work//#raw'],
    ['page', 'private', '//work//#raw', '1'],
  ]);
  assert.deepEqual(await source.filters(), {
    definitions: [
      {
        type: 'text',
        key: 'query',
        label: 'query',
        defaultValue: 'Private book',
      },
    ],
    values: { query: 'Private book' },
  });
  assert.equal(
    (
      await source.resolveUrl({
        path: '/chapter//raw#fragment',
        kind: 'chapter',
      })
    ).url,
    'private|/chapter//raw#fragment|false',
  );
  assert.equal(
    (
      await source.chapter({
        path: '/chapter//raw#fragment',
        work: details.path,
      })
    ).html,
    '<p>Private book/chapter//raw#fragment</p>',
  );
});

test('failed or invalid legacy page requests never become cached empty pages', async () => {
  const calls = [];
  const runtime = init({
    modules: { '@fixture/probe': { note: (...value) => calls.push(value) } },
  });
  const source = await runtime.load(
    'retry',
    `
    const {note}=require('@fixture/probe');let first=0,second=0;
    module.exports.default={id:'retry',name:'Retry',version:'1',site:'https://example.org',
      popularNovels(){return []},
      parseNovel(path){return {path,name:'Retry',totalPages:7,chapters:[{path:'c7',name:'Seven',page:'7'}]}},
      parsePage(path,page){note(path,page);
        if(page==='1'&&++first===1)throw new Error('first-page failure');
        if(page==='2'&&++second===1)return {chapters:[{path:'bad',name:'Bad',chapterNumber:'invalid'}]};
        return {chapters:page==='3'?[]:[{path:'c'+page,name:'Chapter '+page}]};
      },parseChapter(){return '<p>Chapter</p>'}};
  `,
  );
  await assert.rejects(source.details({ path: 'w' }), /first-page failure/);
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 7 }), {
    chapters: [{ path: 'c7', title: 'Seven' }],
  });
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 1 }), {
    chapters: [{ path: 'c1', title: 'Chapter 1' }],
  });
  await assert.rejects(
    source.getChapterPage({ path: 'w', page: 2 }),
    /number/i,
  );
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 2 }), {
    chapters: [{ path: 'c2', title: 'Chapter 2' }],
  });
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 2 }), {
    chapters: [{ path: 'c2', title: 'Chapter 2' }],
  });
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 3 }), {
    chapters: [],
  });
  assert.deepEqual(await source.getChapterPage({ path: 'w', page: 3 }), {
    chapters: [],
  });
  assert.deepEqual(calls, [
    ['w', '1'],
    ['w', '1'],
    ['w', '2'],
    ['w', '2'],
    ['w', '3'],
  ]);
});

test('missing optional legacy operations reject explicitly and settings writes never expose a host return value', async () => {
  const backing = createMemoryStorage();
  const runtime = init({
    storage: {
      ...backing,
      async set(key, name, value) {
        backing.module(key).storage.set(name, value);
        return { raw: 'private host result' };
      },
    },
  });
  const source = await runtime.load(
    'optional',
    `module.exports.default={id:'optional',name:'Optional',version:'1',site:'https://example.org',
    pluginSettings:{enabled:{type:'Switch',label:'Enabled',value:false}},popularNovels(){return []},
    parseNovel(path){return {path,name:'Optional',chapters:[]}},parseChapter(){return '<p>Chapter</p>'}};`,
  );
  await assert.rejects(
    source.search({ query: 'q', page: 1 }),
    /does not implement search/,
  );
  await assert.rejects(
    source.getChapterPage({ path: 'w', page: 1 }),
    /does not implement getChapterPage/,
  );
  assert.equal(
    await source.settingSet({ storageKey: 'enabled', value: true }),
    null,
  );
  assert.equal((await source.settings()).values.enabled, true);
});

const identitySource = `const identity=require('@fixture/identity');module.exports.default={
  get id(){return identity.id},get name(){return identity.name},get version(){return identity.version},
  get lang(){return identity.lang},get site(){return identity.site},
  popularNovels(){return []},parseNovel(path){return {path,name:'Work',chapters:[]}},parseChapter(){return '<p>Chapter</p>'}};`;
const identityFixture = () => ({
  id: 'identity',
  name: '  Historical label  ',
  version: 'preview / old version',
  site: 'legacy:opaque // base#fragment',
});
test('required legacy metadata slots reject missing and malformed scalar types without inventing identity', async () => {
  for (const key of ['id', 'name', 'version', 'site', 'lang']) {
    for (const value of [
      { private: true },
      () => ({ private: true }),
      null,
      7,
    ]) {
      const identity = { ...identityFixture(), [key]: value };
      await assert.rejects(
        init({ modules: { '@fixture/identity': identity } }).load(
          'identity',
          identitySource,
          'identity',
          false,
        ),
        /Runtime metadata.*string/i,
        key,
      );
    }
    if (key !== 'lang') {
      const identity = identityFixture();
      delete identity[key];
      await assert.rejects(
        init({ modules: { '@fixture/identity': identity } }).load(
          'identity',
          identitySource,
          'identity',
          false,
        ),
        /Runtime metadata.*string/i,
        key,
      );
    }
  }
});
test('legacy metadata refresh revalidates scalar types and preserves initial frozen historical strings', async () => {
  const identity = identityFixture();
  const runtime = init({ modules: { '@fixture/identity': identity } });
  const source = await runtime.load('identity', identitySource);
  assert.equal('lang' in source.metadata, false);
  assert.equal(source.metadata.name, identity.name);
  assert.equal(source.metadata.version, identity.version);
  assert.equal(source.metadata.baseUrl, identity.site);
  // site is pinned for this load; the malformed-site load case is covered above.
  for (const key of ['id', 'name', 'version', 'lang']) {
    const previous = identity[key];
    identity[key] = { private: true };
    await assert.rejects(
      runtime.call('plugin.metadata', { id: 'identity' }),
      /Runtime metadata.*string/i,
      key,
    );
    identity[key] = previous;
  }
  identity.lang = 'Historical / 自由';
  identity.name = 'Updated name';
  identity.site = 'legacy:new // base#fragment';
  const metadata = await runtime.call('plugin.metadata', { id: 'identity' });
  assert.equal(metadata.lang, identity.lang);
  assert.equal(metadata.name, identity.name);
  assert.equal(metadata.baseUrl, source.metadata.baseUrl);
  assert.equal((await source.resolveUrl({ path: '/book', kind: 'work' })).url, source.metadata.baseUrl + '/book');
  const next = await runtime.load('identity', identitySource);
  assert.equal(next.metadata.baseUrl, identity.site);
  assert.equal(Object.isFrozen(metadata), true);
  assert.equal(source.metadata.name, '  Historical label  ');
  assert.equal(source.metadata.baseUrl, 'legacy:opaque // base#fragment');
});

test('every bound canonical operation and matching RPC finalizes storage on success and failure', async () => {
  const storage = createMemoryStorage(),
    flushes = [],
    state = { fail: false };
  const runtime = init({
    modules: { '@fixture/state': state },
    storage: {
      ...storage,
      async flush(key, beforeCommit) {
        const receipt = await storage.flush(key, beforeCommit);
        // Count actual commits, not attempts to drain an empty journal.
        if (receipt) flushes.push(key);
        return receipt;
      },
    },
  });
  const source = await runtime.load(
    'fixture',
    v3Source({
      methods: `
    async getSettings({storage}){storage.set('settings-read',true);if(require('@fixture/state').fail)throw new Error('operation failed');return [{type:'switch',key:'enabled',label:'Enabled',defaultValue:false}]},
    async getFilters(){return [{type:'text',key:'query',label:'Query',defaultValue:'',autocomplete:true}]},
    async getChapterPage(){return {chapters:[]}},
  `,
      registration: `events.handle(NekoriEvents.InputAutocomplete,()=>[]);`,
    }),
  );
  const cases = [
    ['homepage', undefined],
    ['homepageAction', { action: { type: 'popular' }, page: 1 }],
    ['search', { query: 'q', page: 1 }],
    ['details', { path: 'w' }],
    ['getChapterPage', { path: 'w', page: 1 }],
    ['chapter', { path: 'c', work: 'w' }],
    ['filters', undefined],
    ['settings', undefined],
    ['settingSet', { storageKey: 'enabled', value: true }],
    ['filterSuggestions', { filterKey: 'query', query: '' }],
    ['resolveUrl', { path: '/c', kind: 'chapter' }],
  ];
  for (const [operation, input] of cases) {
    for (const rpc of [false, true]) {
      for (const fail of [false, true]) {
        state.fail = fail;
        flushes.length = 0;
        const invoke = () =>
          rpc
            ? runtime.call('plugin.' + operation, { id: 'fixture', ...input })
            : source[operation](input);
        if (fail) await assert.rejects(invoke, /operation failed/);
        else await invoke();
        assert.deepEqual(
          flushes,
          ['fixture'],
          operation + ' ' + rpc + ' ' + fail,
        );
      }
    }
  }
  for (const fail of [false, true]) {
    state.fail = fail;
    flushes.length = 0;
    const invoke = () => runtime.call('plugin.metadata', { id: 'fixture' });
    if (fail) await assert.rejects(invoke, /operation failed/);
    else await invoke();
    assert.deepEqual(flushes, ['fixture'], 'metadata ' + fail);
  }
});

test('V3 cannot capture legacy modules before, during or after registration', async () => {
  const names = ['@libs/storage', '@libs/fetch', '@libs/pluginError', '@libs/isAbsoluteUrl',
    '@libs/aes', '@nekori/plugin', '@nekori/pluginMetadata', '@nekori/aes'];
  for (const v3Only of [false, true]) {
    const warnings = [];
    const runtime = init({
      v3Only,
      warn: message => warnings.push(message),
      modules: Object.fromEntries(names.map(name => [name, {}])),
    });
    const source = await runtime.load('fixture', v3Source({
      registration: 'if (' + JSON.stringify(names) + '.some(name => require(name) !== undefined)) throw Error("legacy import");',
      methods: 'chapter() { return {state:"ready",html:typeof require("@libs/fetch")}; },',
    }));
    assert.equal((await source.chapter({path:'/1', work:'/work'})).html, 'undefined');
    assert.equal(warnings.length, names.length + 1);
    await runtime.remove('fixture');
    if (!v3Only) {
      await assert.rejects(runtime.load('fixture', 'const captured=require("@libs/fetch");' + v3Source()),
        /V3 plugins cannot import @libs\/fetch/);
    }
  }
});

test('LNReader and older Nekori sources retain their private helpers', async () => {
  for (const version of [undefined, 1, 2]) {
    const runtime = init({warn() {}});
    const source = await runtime.load('legacy', `
      const {fetchApi,fetchText,fetchProto,fetchViaWebview} = require('@libs/fetch');
      if (![fetchApi,fetchText,fetchProto,fetchViaWebview].every(fn => typeof fn === 'function')) throw Error('fetch');
      if (!require('@libs/isAbsoluteUrl').isUrlAbsolute('//example.org')) throw Error('URL');
      const {createPluginError, PluginError} = require('@libs/pluginError');
      if (createPluginError(PluginError.RateLimited).status !== 429) throw Error('status');
    ` + legacySource(version));
    assert.equal(source.metadata.id, 'legacy');
    await runtime.remove('legacy');
  }
});
