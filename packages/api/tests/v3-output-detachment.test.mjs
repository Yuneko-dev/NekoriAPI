import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('source-owned array methods cannot bypass nested projections through handles or RPC', async () => {
  let overriddenCalls = 0;
  const owned = items =>
    Object.assign(items, {
      map() {
        overriddenCalls++;
        return this;
      },
    });
  const options = owned([
    { label: 'A', value: 'a', compatibility: { private: true } },
  ]);
  const children = owned([
    {
      type: 'picker',
      key: 'setting',
      label: 'Setting',
      defaultValue: 'a',
      options,
      site: 'private',
    },
  ]);
  const raw = {
    homepage: owned([
      { type: 'popular', site: 'private' },
      { type: 'custom', title: 'Custom', value: 'custom', raw: 'private' },
    ]),
    items: owned([
      { path: '//work//#raw', title: 'Work', compatibility: { private: true } },
    ]),
    chapters: owned([
      {
        path: '//chapter//#raw',
        title: 'Chapter',
        scanlators: owned(['Team']),
        compatibility: { private: true },
      },
    ]),
    settings: owned([
      { type: 'group', label: 'Settings', children, raw: 'private' },
    ]),
    filters: owned([
      {
        type: 'group',
        label: 'Filters',
        raw: 'private',
        children: owned([
          {
            type: 'picker',
            key: 'filter',
            label: 'Filter',
            defaultValue: 'a',
            options,
          },
          {
            type: 'text',
            key: 'query',
            label: 'Query',
            defaultValue: '',
            autocomplete: true,
          },
        ]),
      },
    ]),
    options,
  };
  const runtime = init({ modules: { '@fixture/data': raw } });
  const source = await runtime.load(
    'fixture',
    v3Source({
      methods: `
      async renderHomepage(){return require('@fixture/data').homepage},
      async getSettings(){return require('@fixture/data').settings},
      async getFilters(){return require('@fixture/data').filters},
      async search(){return {items:require('@fixture/data').items,hasNextPage:false,totalPages:1,raw:this}},
      async details({path}){return {path,title:'Work',layout:'paged',totalPages:2,chapters:require('@fixture/data').chapters,raw:this}},
      async getChapterPage(){return {chapters:require('@fixture/data').chapters,raw:this}},
    `,
      browse: `return {items:require('@fixture/data').items,hasNextPage:false,totalPages:1,raw:ctx};`,
      registration: `events.handle(NekoriEvents.FilterAutocomplete,()=>require('@fixture/data').options);`,
    }),
  );
  const page = {
    items: [{ path: '//work//#raw', title: 'Work' }],
    hasNextPage: false,
    totalPages: 1,
  };
  const chapter = {
    path: '//chapter//#raw',
    title: 'Chapter',
    scanlators: ['Team'],
  };
  const cases = [
    [
      'homepage',
      undefined,
      [
        { type: 'popular' },
        { type: 'custom', title: 'Custom', value: 'custom' },
      ],
    ],
    ['homepageAction', { action: { type: 'popular' }, page: 1 }, page],
    ['search', { query: 'q', page: 1 }, page],
    [
      'details',
      { path: '//work//#raw' },
      {
        path: '//work//#raw',
        title: 'Work',
        layout: 'paged',
        totalPages: 2,
        chapters: [chapter],
      },
    ],
    [
      'getChapterPage',
      { path: '//work//#raw', page: 2 },
      { chapters: [chapter] },
    ],
    [
      'settings',
      undefined,
      {
        definitions: [
          {
            type: 'group',
            label: 'Settings',
            children: [
              {
                type: 'picker',
                key: 'setting',
                label: 'Setting',
                defaultValue: 'a',
                options: [{ label: 'A', value: 'a' }],
              },
            ],
          },
        ],
        values: { setting: 'a' },
      },
    ],
    [
      'filters',
      undefined,
      {
        definitions: [
          {
            type: 'group',
            label: 'Filters',
            children: [
              {
                type: 'picker',
                key: 'filter',
                label: 'Filter',
                defaultValue: 'a',
                options: [{ label: 'A', value: 'a' }],
              },
              {
                type: 'text',
                key: 'query',
                label: 'Query',
                defaultValue: '',
                autocomplete: true,
              },
            ],
          },
        ],
        values: { filter: 'a', query: '' },
      },
    ],
    [
      'filterSuggestions',
      { filterKey: 'query', query: '' },
      { suggestions: [{ label: 'A', value: 'a' }] },
    ],
  ];
  for (const [operation, input, expected] of cases) {
    for (const rpc of [false, true]) {
      const result = rpc
        ? await runtime.call('plugin.' + operation, { id: 'fixture', ...input })
        : await source[operation](input);
      assert.deepEqual(
        result,
        expected,
        operation + (rpc ? ' RPC' : ' handle'),
      );
      const checkArrays = value => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          assert.equal(Object.hasOwn(value, 'map'), false);
          assert.equal(Object.getPrototypeOf(value), Array.prototype);
          assert.equal(Object.values(raw).includes(value), false);
        }
        for (const child of Object.values(value)) checkArrays(child);
      };
      checkArrays(result);
      if (result.items) result.items[0].title = 'mutated output';
      if (result.chapters) {
        result.chapters[0].title = 'mutated output';
        result.chapters[0].scanlators.push('mutated output');
      }
      if (result.suggestions) result.suggestions[0].label = 'mutated output';
      if (result.definitions)
        result.definitions[0].children[0].options[0].label = 'mutated output';
    }
  }
  assert.equal(overriddenCalls, 0);
  assert.equal(raw.items[0].title, 'Work');
  assert.equal(raw.chapters[0].title, 'Chapter');
  assert.equal(raw.chapters[0].scanlators.length, 1);
  assert.equal(options[0].label, 'A');
});

test('changing scalar getters cannot put raw objects into validated outgoing string slots', async () => {
  const runtime = init();
  const source = await runtime.load(
    'fixture',
    v3Source({
      browse: `
    let reads=0;
    return {items:[{path:'p',get title(){return ++reads===1?'Valid':{private:ctx}}}],hasNextPage:false};
  `,
    }),
  );
  for (const rpc of [false, true]) {
    const invoke = () =>
      rpc
        ? runtime.call('plugin.homepageAction', {
            id: 'fixture',
            action: { type: 'popular' },
            page: 1,
          })
        : source.homepageAction({ action: { type: 'popular' }, page: 1 });
    await assert.rejects(invoke, /title|string/i);
  }
});

test('changing chapter array indices cannot put raw objects into outgoing chapter slots', async () => {
  const runtime = init();
  const source = await runtime.load(
    'fixture',
    v3Source({
      methods: `
    async getChapterPage(){let reads=0;const chapters=[];
      Object.defineProperty(chapters,0,{enumerable:true,get(){return {path:'c',title:++reads<=2?'Valid':{private:this}}}});
      return {chapters};
    },
  `,
    }),
  );
  await assert.rejects(
    source.getChapterPage({ path: 'w', page: 1 }),
    /title|string/i,
  );
  await assert.rejects(
    runtime.call('plugin.getChapterPage', {
      id: 'fixture',
      path: 'w',
      page: 1,
    }),
    /title|string/i,
  );
});

test('legacy setting validation consumes detached options rather than source-owned array methods', async () => {
  const runtime = init();
  const source = await runtime.load(
    'legacy',
    `
    const options=[{label:'A',value:'a',compatibility:{private:true}}];
    options.map=function(){return this};options.some=()=>true;
    module.exports.default={id:'legacy',name:'Legacy',version:'1',site:'https://example.org',
      pluginSettings:{pick:{type:'Select',label:'Pick',value:'a',options}},popularNovels(){return []},
      parseNovel(path){return {path,name:'Legacy',chapters:[]}},parseChapter(){return '<p>Chapter</p>'}};
  `,
  );
  assert.deepEqual(await source.settings(), {
    definitions: [
      {
        type: 'picker',
        key: 'pick',
        label: 'Pick',
        defaultValue: 'a',
        options: [{ label: 'A', value: 'a' }],
      },
    ],
    values: { pick: 'a' },
  });
  await assert.rejects(
    source.settingSet({ storageKey: 'pick', value: 'undeclared' }),
    /option|value/i,
  );
  await assert.rejects(
    runtime.call('plugin.settingSet', {
      id: 'legacy',
      storageKey: 'pick',
      value: 'undeclared',
    }),
    /option|value/i,
  );
  assert.equal((await source.settings()).values.pick, 'a');
});
