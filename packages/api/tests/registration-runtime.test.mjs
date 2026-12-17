import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { NekoriEvents } from '../src/sdk.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('production SDK seals registration and keeps request/broadcast event families separate', async () => {
  for (const registration of [
    `events.handle(NekoriEvents.HomepageAction,()=>({items:[],hasNextPage:false}));`,
    `events.handle(NekoriEvents.SettingChange,()=>{});`,
    `events.on(NekoriEvents.HomepageAction,()=>{});`,
    `return events;`,
    `return Promise.resolve();`,
  ]) {
    await assert.rejects(init().load('fixture', v3Source({ registration })), /Duplicate|broadcast|request|synchronous/i);
  }
  assert.equal(NekoriEvents.InputAutocomplete, 'input.autocomplete');
  let registrar;
  const runtime = init({ modules: { '@fixture/probe': { capture(value) { registrar = value; } } } });
  await runtime.load('fixture', v3Source({ registration: `require('@fixture/probe').capture(events);` }));
  assert.throws(() => registrar.handle('input.autocomplete', () => []), /sealed/);
  assert.throws(() => registrar.on('setting.change', () => {}), /sealed/);
});

test('effective chapter content type follows loaded response, chapter hint, work hint, manifest then novel', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ manifest: { defaultContentType: 'mixed' }, methods: `
    async details({path}) {
      if (path === '/image-work') return {path,title:'Image Work',contentType:'image',layout:'flat',chapters:[{path:'/img-ch',title:'Image chapter'}]};
      return {path,title:'Mixed Work',contentType:'mixed',layout:'flat',chapters:[
        {path:'/hint',title:'Hint',contentType:'video'}, {path:'/work',title:'Work hint'},
      ]};
    },
    async chapter({path}) {return {state:'ready',html:'body',...(path==='/explicit'?{contentType:'image'}:{})};},
  ` }));
  await runtime.call('plugin.details', { id: 'fixture', path: '/mixed-work' });
  await runtime.call('plugin.details', { id: 'fixture', path: '/image-work' });
  for (const [path, work, type] of [
    ['/explicit', '/mixed-work', 'image'], ['/hint', '/mixed-work', 'video'],
    ['/work', '/mixed-work', 'mixed'], ['/img-ch', '/image-work', 'image'],
    ['/unknown', '/unknown', 'mixed'],
  ]) {
    const canonical = await runtime.call('plugin.chapter', { id: 'fixture', path, work });
    assert.equal(canonical.contentType, type);
    assert.equal(canonical.type, undefined);
    assert.equal(canonical.html, 'body');
    assert.equal((await runtime.get('fixture').chapter({path,work})).contentType,type);
  }
  await runtime.load('fixture', v3Source());
  assert.equal((await runtime.call('plugin.chapter', { id: 'fixture', path: '/unknown', work: '/unknown' })).contentType, 'novel');
});
