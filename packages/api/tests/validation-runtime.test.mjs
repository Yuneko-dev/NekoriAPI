import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import {
  ContentType,
  isAllowedChapterContentType,
  isAllowedWorkContentType,
} from '../src/sdk.ts';
import { v3Source } from './plugin-fixtures.mjs';
import { validateFilters, validateSettings } from '../src/schema/schema.ts';

test('restart guidance belongs only to durable setting leaves', () => {
  const field = { type: 'switch', key: 'slow', label: 'Slow', defaultValue: false };
  for (const requiresRestart of [undefined, false, true]) {
    for (const persistence of [undefined, 'persistent', 'until-update'])
      validateSettings([{
        ...field,
        ...(persistence === undefined ? {} : { persistence }),
        ...(requiresRestart === undefined ? {} : { requiresRestart }),
      }]);
  }
  validateSettings([{ ...field, persistence: 'session', requiresRestart: false }]);
  for (const requiresRestart of ['true', 1, null, {}, []])
    assert.throws(() => validateSettings([{ ...field, requiresRestart }]), /boolean/);
  for (const requiresRestart of [false, true]) {
    assert.throws(() => validateFilters([{ ...field, requiresRestart }]), /Filter/);
    for (const layout of [{ type: 'separator' }, { type: 'group', label: 'Group', children: [] }])
      assert.throws(() => validateSettings([{ ...layout, requiresRestart }]), /Layout/);
  }
  assert.throws(() => validateSettings([{ ...field, persistence: 'session', requiresRestart: true }]), /Session/);
});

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
  await assert.rejects(runtime.call('plugin.filters', { id: 'fixture' }), /handler|autocomplete|input.autocomplete/i);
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
    await assert.rejects(runtime.call('plugin.chapter', { id: 'fixture', path: '/c', work: '/w' }));
  }
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `async getChapterPage(){return {chapters:[]};},` }));
  for (const page of [0, -1, 1.1, '02', ' 2', null]) {
    await assert.rejects(runtime.call('plugin.getChapterPage', { id: 'fixture', path: '/w', page }), /page/i);
  }
});

test('3-tier content-type policy helpers enforce single-type and mixed plugin invariants', () => {
  const all = [
    ContentType.Novel,
    ContentType.Image,
    ContentType.Video,
    ContentType.Mixed,
  ];
  for (const pluginDefault of [
    ContentType.Novel,
    ContentType.Image,
    ContentType.Video,
  ]) {
    for (const candidate of all) {
      assert.equal(
        isAllowedWorkContentType(candidate, pluginDefault),
        candidate === pluginDefault,
      );
      for (const workType of [undefined, ...all]) {
        assert.equal(
          isAllowedChapterContentType(candidate, pluginDefault, workType),
          candidate === pluginDefault,
        );
      }
    }
  }
  for (const candidate of all) {
    assert.equal(isAllowedWorkContentType(candidate, ContentType.Mixed), true);
    assert.equal(
      isAllowedChapterContentType(candidate, ContentType.Mixed, undefined),
      true,
    );
    assert.equal(
      isAllowedChapterContentType(
        candidate,
        ContentType.Mixed,
        ContentType.Mixed,
      ),
      candidate !== ContentType.Novel,
    );
    for (const singleWork of [
      ContentType.Novel,
      ContentType.Image,
      ContentType.Video,
    ]) {
      assert.equal(
        isAllowedChapterContentType(candidate, ContentType.Mixed, singleWork),
        candidate === singleWork,
      );
    }
  }
});

test('single-type V3 plugins (novel, image, video) reject mismatched work, chapter, page, hints and ChapterResult types', async () => {
  const all = ['novel', 'image', 'video', 'mixed'];
  for (const pluginDefault of ['novel', 'image', 'video']) {
    const mismatched = all.filter(type => type !== pluginDefault);
    for (const bad of mismatched) {
      const runtime = init();
      await runtime.load(
        'fixture',
        v3Source({
          manifest: { defaultContentType: pluginDefault },
          browse: `return {items:[{path:'/w',title:'W',contentType:${JSON.stringify(bad)}}],hasNextPage:false};`,
          methods: `
            async search(){return {items:[{path:'/w',title:'W',contentType:${JSON.stringify(bad)}}],hasNextPage:false}},
            async details({path}){
              if(path==='/bad-work') return {path,title:'W',contentType:${JSON.stringify(bad)},layout:'flat',chapters:[{path:'/c',title:'C'}]};
              if(path==='/bad-chapter') return {path,title:'W',contentType:${JSON.stringify(pluginDefault)},layout:'flat',chapters:[{path:'/c',title:'C',contentType:${JSON.stringify(bad)}}]};
              return {path,title:'W',contentType:${JSON.stringify(pluginDefault)},layout:'paged',totalPages:2,chapters:[{path:'/c1',title:'C1',contentType:${JSON.stringify(pluginDefault)}}]};
            },
            async getChapterPage({page}){
              return {chapters:[{path:'/c'+page,title:'C'+page,contentType:page===2?${JSON.stringify(bad)}:${JSON.stringify(pluginDefault)}}]};
            },
            async chapter({path}){
              return {state:'ready',html:'<p>ok</p>',...(path==='/bad'?{contentType:${JSON.stringify(bad)}}:{contentType:${JSON.stringify(pluginDefault)}})};
            },
          `,
        }),
      );
      await assert.rejects(
        runtime.call('plugin.homepageAction', {
          id: 'fixture',
          action: { type: 'popular' },
          page: 1,
        }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.search', { id: 'fixture', query: 'q', page: 1 }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.details', { id: 'fixture', path: '/bad-work' }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.details', { id: 'fixture', path: '/bad-chapter' }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.getChapterPage', {
          id: 'fixture',
          path: '/ok',
          page: 2,
        }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.chapter', {
          id: 'fixture',
          path: '/bad',
          work: '/ok',
        }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.chapter', {
          id: 'fixture',
          path: '/ok',
          work: '/ok',
          contentHints: { workContentType: bad },
        }),
        /incompatible/,
      );
      await assert.rejects(
        runtime.call('plugin.chapter', {
          id: 'fixture',
          path: '/ok',
          work: '/ok',
          contentHints: { chapterContentType: bad },
        }),
        /incompatible/,
      );
      const validDetails = await runtime.call('plugin.details', {
        id: 'fixture',
        path: '/ok',
      });
      assert.equal(validDetails.contentType, pluginDefault);
      const validPage = await runtime.call('plugin.getChapterPage', {
        id: 'fixture',
        path: '/ok',
        page: 1,
      });
      assert.equal(validPage.chapters[0].contentType, pluginDefault);
      const validChapter = await runtime.call('plugin.chapter', {
        id: 'fixture',
        path: '/ok',
        work: '/ok',
      });
      assert.equal(validChapter.contentType, pluginDefault);
    }
  }
});

test('mixed V3 plugins enforce work-to-chapter invariants while allowing cold chapter calls', async () => {
  const runtime = init();
  await runtime.load(
    'fixture',
    v3Source({
      manifest: { defaultContentType: 'mixed' },
      methods: `
        async details({path}){
          if(path==='/novel-ok') return {path,title:'N',contentType:'novel',layout:'paged',totalPages:2,chapters:[{path:'/c1',title:'C1',contentType:'novel'},{path:'/c2',title:'C2'}]};
          if(path.startsWith('/novel-bad-')) return {path,title:'N',contentType:'novel',layout:'flat',chapters:[{path:'/c',title:'C',contentType:path.slice('/novel-bad-'.length)}]};
          if(path==='/mixed-ok') return {path,title:'M',contentType:'mixed',layout:'paged',totalPages:2,chapters:[{path:'/ci',title:'I',contentType:'image'},{path:'/cv',title:'V',contentType:'video'},{path:'/cm',title:'M',contentType:'mixed'},{path:'/cd',title:'D'}]};
          if(path==='/mixed-bad-novel') return {path,title:'M',contentType:'mixed',layout:'flat',chapters:[{path:'/c',title:'C',contentType:'novel'}]};
          if(path==='/implicit-mixed-ok') return {path,title:'M',layout:'paged',totalPages:2,chapters:[{path:'/c1',title:'C1',contentType:'image'}]};
          if(path==='/implicit-mixed-bad-novel') return {path,title:'M',layout:'flat',chapters:[{path:'/c',title:'C',contentType:'novel'}]};
          return {path,title:'Img',contentType:'image',layout:'flat',chapters:[{path:'/c',title:'C',contentType:'image'}]};
        },
        async search(){
          return {items:[{path:'/implicit-mixed-ok',title:'M',contentType:'novel'}],hasNextPage:false};
        },
        async getChapterPage({path,page}){
          if(path==='/novel-ok'&&page===2) return {chapters:[{path:'/p2',title:'P2',contentType:'image'}]};
          if((path==='/mixed-ok'||path==='/implicit-mixed-ok')&&page===2) return {chapters:[{path:'/p2',title:'P2',contentType:'novel'}]};
          return {chapters:[{path:'/p'+page,title:'P'+page}]};
        },
        async chapter({path}){
          const type = path.startsWith('/type:') ? path.slice('/type:'.length) : undefined;
          return {state:'ready',html:'<p>ok</p>',...(type?{contentType:type}:{})};
        },
      `,
    }),
  );

  // Cold chapter() when workType is unknown allows any valid ContentType.
  for (const type of ['novel', 'image', 'video', 'mixed']) {
    const cold = await runtime.call('plugin.chapter', {
      id: 'fixture',
      path: `/type:${type}`,
      work: '/cold-unknown-work',
    });
    assert.equal(cold.contentType, type);
  }

  // work = novel allows novel chapters and forbids image/mixed/video chapters.
  const novelDetails = await runtime.call('plugin.details', {
    id: 'fixture',
    path: '/novel-ok',
  });
  assert.equal(novelDetails.contentType, 'novel');
  assert.equal(
    (
      await runtime.call('plugin.chapter', {
        id: 'fixture',
        path: '/c2',
        work: '/novel-ok',
      })
    ).contentType,
    'novel',
  );
  assert.equal(
    (
      await runtime.call('plugin.chapter', {
        id: 'fixture',
        path: '/type:novel',
        work: '/novel-ok',
      })
    ).contentType,
    'novel',
  );
  for (const bad of ['image', 'mixed', 'video']) {
    await assert.rejects(
      runtime.call('plugin.details', {
        id: 'fixture',
        path: `/novel-bad-${bad}`,
      }),
      /incompatible/,
    );
    await assert.rejects(
      runtime.call('plugin.chapter', {
        id: 'fixture',
        path: `/type:${bad}`,
        work: '/novel-ok',
      }),
      /incompatible/,
    );
    await assert.rejects(
      runtime.call('plugin.chapter', {
        id: 'fixture',
        path: `/type:${bad}`,
        work: '/cold-work',
        contentHints: { workContentType: 'novel' },
      }),
      /incompatible/,
    );
  }
  await assert.rejects(
    runtime.call('plugin.getChapterPage', {
      id: 'fixture',
      path: '/novel-ok',
      page: 2,
    }),
    /incompatible/,
  );

  // Explicit work = mixed allows image/video/mixed chapters and forbids novel chapters.
  const mixedDetails = await runtime.call('plugin.details', {
    id: 'fixture',
    path: '/mixed-ok',
  });
  assert.equal(mixedDetails.contentType, 'mixed');
  for (const allowed of ['image', 'video', 'mixed']) {
    assert.equal(
      (
        await runtime.call('plugin.chapter', {
          id: 'fixture',
          path: `/type:${allowed}`,
          work: '/mixed-ok',
        })
      ).contentType,
      allowed,
    );
  }
  await assert.rejects(
    runtime.call('plugin.details', {
      id: 'fixture',
      path: '/mixed-bad-novel',
    }),
    /incompatible/,
  );
  await assert.rejects(
    runtime.call('plugin.details', {
      id: 'fixture',
      path: '/implicit-mixed-bad-novel',
    }),
    /incompatible/,
  );
  await assert.rejects(
    runtime.call('plugin.getChapterPage', {
      id: 'fixture',
      path: '/mixed-ok',
      page: 2,
    }),
    /incompatible/,
  );
  await assert.rejects(
    runtime.call('plugin.chapter', {
      id: 'fixture',
      path: '/type:novel',
      work: '/mixed-ok',
    }),
    /incompatible/,
  );
  await assert.rejects(
    runtime.call('plugin.chapter', {
      id: 'fixture',
      path: '/type:novel',
      work: '/cold-work',
      contentHints: { workContentType: 'mixed' },
    }),
    /incompatible/,
  );

  // Implicit work = mixed (details omits contentType) overwrites stale search workType
  // and enforces mixed->no-novel on subsequent getChapterPage and chapter calls.
  await runtime.call('plugin.search', { id: 'fixture', query: 'm', page: 1 });
  const implicitMixed = await runtime.call('plugin.details', {
    id: 'fixture',
    path: '/implicit-mixed-ok',
  });
  assert.equal(implicitMixed.contentType, undefined);
  assert.equal(
    (
      await runtime.call('plugin.chapter', {
        id: 'fixture',
        path: '/type:image',
        work: '/implicit-mixed-ok',
      })
    ).contentType,
    'image',
  );
  await assert.rejects(
    runtime.call('plugin.getChapterPage', {
      id: 'fixture',
      path: '/implicit-mixed-ok',
      page: 2,
    }),
    /incompatible/,
  );
  await assert.rejects(
    runtime.call('plugin.chapter', {
      id: 'fixture',
      path: '/type:novel',
      work: '/implicit-mixed-ok',
    }),
    /incompatible/,
  );
});
