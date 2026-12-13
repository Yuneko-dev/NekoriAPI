import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';

const intro = { path: 'chapters/1', name: 'Chapter 1' };
const noRequest = "throw Error('unexpected chapter-page request')";
const load = (novel, pageBody = noRequest) =>
  init().load(
    'source',
    `
  module.exports.default = {
    id: 'source', name: 'Source', version: '1', site: 'https://example.org/',
    parseNovel(path) { return { path, name: 'Book', ...${JSON.stringify(
      novel,
    )} }; },
    parsePage(path, page) { ${pageBody} }
  };
`,
  );
const details = source => source.details({ path: 'works/1' });

test('a legacy recovery parsePage does not turn complete AO3-style details into numeric pages', async () => {
  for (const totalPages of [undefined, 0]) {
    const result = await details(await load({ totalPages, chapters: [intro] }));
    assert.equal(result.layout, 'flat');
    assert.equal(result.totalPages, undefined);
    assert.deepEqual(result.chapters, [
      { path: 'chapters/1', title: 'Chapter 1' },
    ]);
  }
});

test('a legacy parsePage does not discard the named volumes returned by parseNovel', async () => {
  const novel = {
    chapters: [
      { ...intro, page: 'Book One' },
      { path: 'c2', name: 'Two', page: 'Book Two' },
    ],
  };
  const result = await details(await load(novel));
  assert.equal(result.layout, 'volume');
  assert.deepEqual(
    result.chapters.map(chapter => chapter.page),
    ['Book One', 'Book Two'],
  );
});

test('an empty initial legacy list can recover page one without losing its volume label', async () => {
  for (const chapters of [undefined, []]) {
    const source = await load(
      { chapters },
      `
      if (path !== 'works/1' || page !== '1') throw Error('wrong chapter-page arguments');
      return { chapters: [{ path: 'c1', name: 'One', page: 'Book One' }] };
    `,
    );
    const result = await details(source);
    assert.equal(result.layout, 'volume');
    assert.deepEqual(result.chapters, [
      { path: 'c1', title: 'One', page: 'Book One' },
    ]);
  }
  await assert.rejects(
    details(await load({}, "throw Error('page unavailable')")),
    /page unavailable/,
  );
  await assert.rejects(
    details(await load({}, 'return { chapters: {} }')),
    /invalid chapter list/,
  );
});

test('genuinely paginated legacy works retain strict numeric pages and recover missing page one', async () => {
  const source = await load(
    { totalPages: 2, chapters: [{ ...intro, page: '2' }] },
    `
    if (page !== '1') throw Error('cached page should not be requested');
    return { chapters: [{ path: 'c0', name: 'First' }] };
  `,
  );
  const result = await details(source);
  assert.equal(result.layout, 'paged');
  assert.equal(result.totalPages, 2);
  assert.deepEqual(result.chapters, [{ path: 'c0', title: 'First' }]);
  assert.deepEqual(
    (await source.getChapterPage({ path: 'works/1', page: 2 })).chapters,
    [{ path: 'chapters/1', title: 'Chapter 1' }],
  );
  await assert.rejects(
    details(
      await load({ totalPages: 2, chapters: [{ ...intro, page: 'Book One' }] }),
    ),
    /positive integer/,
  );
  await assert.rejects(
    details(await load({ totalPages: '2', chapters: [] })),
    /invalid totalPages/,
  );
  await assert.rejects(
    details(await load({ totalPages: -1, chapters: [] })),
    /invalid totalPages/,
  );
});

test('missing legacy chapters are empty when no recovery getter exists; malformed lists still reject', async () => {
  const source = await init().load(
    'source',
    `
    module.exports.default={id:'source',name:'Source',version:'1',site:'https://example.org/',
      parseNovel(path){return {path,name:'Book',...(path === 'bad' ? {chapters:{}} : {})}}};
  `,
  );
  assert.deepEqual((await details(source)).chapters, []);
  await assert.rejects(source.details({ path: 'bad' }), /invalid chapter list/);
});

test('an unfamiliar or empty legacy status cannot hide a valid work and its chapters', async () => {
  for (const [raw, expected, label] of [
    ['', undefined, undefined],
    ['   ', undefined, undefined],
    ['En curso', 'Unknown', 'En curso'],
    ['Ongoing', 'Ongoing', undefined],
    ['Unknown', 'Unknown', undefined],
    [' COMPLETED ', 'Unknown', ' COMPLETED '],
  ]) {
    const result = await details(
      await load({ chapters: [intro], status: raw }),
    );
    assert.equal(result.status, expected);
    assert.equal(result.statusLabel, label);
    assert.equal(result.chapters[0].path, intro.path);
  }
});

test('flat refresh invalidates older page caches for that work', async () => {
  const source = await init().load(
    'source',
    `
    module.exports.default = {id:'source',name:'Source',version:'1',site:'https://example.org/',
      count:0,
      parseNovel(path){ return ++this.count === 1
        ? {path,name:'Book',totalPages:2,chapters:[{name:'A',path:'a'},{name:'Old',path:'old',page:'2'}]}
        : {path,name:'Book',chapters:[{name:'Flat',path:'flat'}]}; },
      parsePage(){return {chapters:[{name:'Fresh',path:'fresh'}]}}
    };
  `,
  );
  await details(source);
  assert.equal(
    (await source.getChapterPage({ path: 'works/1', page: 2 })).chapters[0]
      .path,
    'old',
  );
  await details(source);
  assert.equal(
    (await source.getChapterPage({ path: 'works/1', page: 2 })).chapters[0]
      .path,
    'fresh',
  );
});

test('V3 projections retain a display-only release label and reject ambiguous or non-text dates', async () => {
  const { v3Source } = await import('./plugin-fixtures.mjs');
  const source = await init().load(
    'fixture',
    v3Source({
      methods: `
      async details({path}) {
        const input = {published:{releaseLabel:'  Not dated  '}, both:{releaseLabel:'hint',releasedAt:'2026-12-01T00:00:00.000Z'},
          blank:{releaseLabel:' '}, number:{releaseLabel:3}, invalid:{releasedAt:'yesterday'}}[path];
        return {path,title:'Book',layout:'flat',chapters:[{path:'c',title:'C',...input,private:'filtered'}]};
      },
      async getChapterPage(){return {chapters:[{path:'c',title:'C',releaseLabel:'Recently',extra:true}]};},
    `,
    }),
  );
  assert.deepEqual((await source.details({ path: 'published' })).chapters, [
    { path: 'c', title: 'C', releaseLabel: '  Not dated  ' },
  ]);
  assert.deepEqual(
    (await source.getChapterPage({ path: 'published', page: 1 })).chapters,
    [{ path: 'c', title: 'C', releaseLabel: 'Recently' }],
  );
  for (const path of ['both', 'blank', 'number', 'invalid'])
    await assert.rejects(source.details({ path }), /release label|releasedAt/);
});

test('V3 details project optional display labels only for the Unknown work status', async () => {
  const { v3Source } = await import('./plugin-fixtures.mjs');
  const source = await init().load(
    'fixture',
    v3Source({
      methods: `
      async details({path}) {
        const input = {raw:{status:'Unknown',statusLabel:'En curso'}, known:{status:'Ongoing',statusLabel:'wrong'},
          missing:{statusLabel:'wrong'}, blank:{status:'Unknown',statusLabel:' '}, nonText:{status:'Unknown',statusLabel:3},
          untyped:{status:'En curso'}}[path];
        return {path,title:'Book',layout:'flat',chapters:[],private:true,...input};
      },
    `,
    }),
  );
  assert.deepEqual(await source.details({ path: 'raw' }), {
    path: 'raw',
    title: 'Book',
    layout: 'flat',
    chapters: [],
    status: 'Unknown',
    statusLabel: 'En curso',
  });
  for (const path of ['known', 'missing', 'blank', 'nonText', 'untyped'])
    await assert.rejects(source.details({ path }), /status/i);
});
