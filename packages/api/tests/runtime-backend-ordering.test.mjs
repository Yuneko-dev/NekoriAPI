import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { createStorageBindings } from '../src/react-native/storage.ts';
import { v3Source } from './plugin-fixtures.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const rpc = (runtime, method, args = {}, options) => runtime.call(method.includes('.') ? method : `plugin.${method}`, { id: 'fixture', ...args }, options);

test('StorageChange observers can await a reentrant acknowledged source call without waiting for own delivery', async () => {
  const completed = deferred(), observed = [], reports = [];
  let runtime;
  runtime = init({ modules: { '@fixture/probe': {
    async follow(change) {
      observed.push(change);
      if (change.key === 'first') await rpc(runtime, 'chapter', { path: 'second', work: 'w' });
      if (change.key === 'second') completed.resolve();
    },
  } }, onDeliveryReport: value => reports.push(value) });
  await runtime.load('fixture', v3Source({ methods: `async chapter({ctx,path}){ctx.storage.set(path,{nested:[null,false,0,'']});return {state:'ready',html:'ok'}}`, registration: `events.on(NekoriEvents.StorageChange, async change => require('@fixture/probe').follow(change));` }));
  await rpc(runtime, 'chapter', { path: 'first', work: 'w' });
  await completed.promise;
  assert.deepEqual(observed.map(value => value.key), ['first', 'second']);
  assert.equal(Object.isFrozen(observed[0].newValue.value.nested), true);
  assert.equal(reports.some(value => value.status === 'failed'), false);
});

test('listener sync/async failures are isolated, sanitized and do not turn acknowledged Save into failure', async () => {
  const delivered = deferred(), reports = [];
  const runtime = init({ modules: { '@fixture/probe': { done: () => delivered.resolve() } }, onDeliveryReport: value => reports.push(value) });
  await runtime.load('fixture', v3Source({ methods: `async getSettings(){return [{type:'switch',key:'enabled',label:'Enabled',defaultValue:false}]}`, registration: `
    events.on(NekoriEvents.SettingChange,()=>{throw new Error('secret-token')});
    events.on(NekoriEvents.SettingChange,async()=>{throw {password:'authored-secret'}});
    events.on(NekoriEvents.SettingChange,()=>require('@fixture/probe').done());
  ` }));
  assert.equal(await rpc(runtime, 'settingSet', { storageKey: 'enabled', value: true }), null);
  await delivered.promise;
  // Native ack is sufficient even while delivery report is completed on a following microtask.
  assert.equal((await rpc(runtime, 'settings')).values.enabled, true);
  assert.equal(JSON.stringify(reports).includes('secret'), false);
  assert.equal(reports.some(value => value.failed === 2 && value.delivered === 1), true);
});

test('delivery queue overload rejects before a native apply and retains ordinary mutations for later retry', async () => {
  const entered = deferred(), release = deferred(), seen = [], storage = createMemoryStorage();
  const runtime = init({ storage, limits: { deliveryBatches: 1 }, modules: { '@fixture/probe': { async note(change) { seen.push(change.key); if (change.key === 'first') { entered.resolve(); await release.promise; } } } } });
  await runtime.load('fixture', v3Source({ methods: `async chapter({ctx,path}){ctx.storage.set(path,true);return {state:'ready',html:'ok'}}`, registration: `events.on(NekoriEvents.StorageChange, change=>require('@fixture/probe').note(change));` }));
  await rpc(runtime, 'chapter', { path: 'first', work: 'w' }); await entered.promise;
  await assert.rejects(rpc(runtime, 'chapter', { path: 'second', work: 'w' }), /capacity/);
  assert.deepEqual(seen, ['first']);
  release.resolve();
  await nextTurn(); // Finish the released observer/finalizer before starting a new external retry root.
  // A later host operation retries the pending ordinary journal through admission again.
  await rpc(runtime, 'settings');
  assert.equal(storage.module('fixture').storage.get('second'), true);
});

test('causal observer-write depth is enforced before commit and reports failure without unbounded recursion', async () => {
  const failed = deferred(), seen = [], native = new Map();
  const storage = createStorageBindings({
    async loadPluginStorage() { return JSON.stringify({ database: Object.fromEntries(native), localStorage: '{}', sessionStorage: '{}' }); },
    async applyPluginStorageMutation(_id, input) { for (const value of JSON.parse(input)) if (value.type === 'set') native.set(value.key, value.value); },
  });
  const runtime = init({ storage, limits: { deliveryDepth: 2 }, onDeliveryReport: value => { if (value.status === 'failed') failed.resolve(); }, modules: { '@fixture/probe': { note: key => seen.push(key) } } });
  await runtime.load('fixture', v3Source({ methods: `async chapter({ctx}){ctx.storage.set('count',0);return {state:'ready',html:'ok'}}`, registration: `events.on(NekoriEvents.StorageChange,({ctx,key,newValue})=>{require('@fixture/probe').note(key);ctx.storage.set('count',newValue.value+1)});` }));
  await rpc(runtime, 'chapter', { path: 'c', work: 'w' }); await failed.promise;
  assert.equal(JSON.parse(native.get('count')).value, 2);
  assert.equal(seen.length, 3);
});

test('busy native finalizer blocks generation replacement without hydrating replacement or releasing writer', async () => {
  const entered = deferred(), release = deferred(); let loads = 0, applies = 0;
  const storage = createStorageBindings({
    async loadPluginStorage() { loads++; return JSON.stringify({ database: {}, localStorage: '{}', sessionStorage: '{}' }); },
    async applyPluginStorageMutation() { applies++; entered.resolve(); await release.promise; },
  });
  const runtime = init({ storage, limits: { drainTimeoutMs: 5 } });
  const source = await runtime.load('fixture', v3Source({ methods: `async chapter({ctx}){ctx.storage.set('value',true);return {state:'ready',html:'ok'}}` }));
  const running = source.chapter({ path: 'c', work: 'w' }); const stopped = assert.rejects(running, /cancel|abort|closed/i);
  await entered.promise;
  await assert.rejects(runtime.load('fixture', v3Source()), /busy/);
  assert.equal(loads, 1); assert.equal(applies, 1);
  release.resolve(); await stopped;
  await runtime.load('fixture', v3Source());
  assert.equal(loads, 2);
});

test('interleaved sessions keep the generation base while ordinary fetch is unrestricted and cancelled on disposal', async () => {
  const calls = [], helper = deferred();
  const runtime = init({
    fetch: async url => { calls.push(String(url)); return new Response('ok'); },
    modules: capabilities => ({ '@fixture/helper': { fetch: capabilities.fetch, capture: () => helper.resolve(capabilities.fetch) } }),
  });
  const source = v3Source({ manifest: { hostPermissions: [] }, methods: `
    async getSettings(){return [{type:'text',key:'mirror',label:'Mirror',defaultValue:'https://example.org',persistence:'session'}]},
    async resolveBaseUrl({settings}){return settings.mirror},
    async chapter({ctx,path}){
      const helper=require('@fixture/helper');helper.capture();
      if(path==='helper')await helper.fetch(ctx.settings.mirror+'/value');else await ctx.fetch(ctx.settings.mirror+'/value');
      return {state:'ready',html:ctx.baseUrl};
    },
  ` });
  await runtime.load('fixture', source);
  const a = await rpc(runtime, 'host.sessionBegin'), b = await rpc(runtime, 'host.sessionBegin');
  await rpc(runtime, 'settingSet', { storageKey: 'mirror', value: 'https://a.example.org' }, a);
  await rpc(runtime, 'settingSet', { storageKey: 'mirror', value: 'https://b.example.org' }, b);
  const results = await Promise.all([rpc(runtime, 'chapter', { path: 'ctx', work: 'w' }, a), rpc(runtime, 'chapter', { path: 'helper', work: 'w' }, b), rpc(runtime, 'metadata', {}, a)]);
  assert.equal(results[0].html, 'https://example.org');
  assert.equal(results[1].html, 'https://example.org');
  assert.equal(results[2].baseUrl, 'https://example.org');
  assert.deepEqual(calls.sort(), ['https://a.example.org/value', 'https://b.example.org/value']);
  const captured = await helper.promise;
  await runtime.remove('fixture');
  await assert.rejects(captured('https://example.org/value'), /closed|cancel|abort/i);
});

test('B14 supplied hints override resident entries, explicit empty bypasses them and never reaches author handler', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ manifest: { defaultContentType: 'mixed' }, methods: `
    async details({path}){return {path,title:path,contentType:'mixed',layout:'flat',chapters:[{path:'c',title:'C',contentType:'video'}]}},
    async chapter(input){if(Object.hasOwn(input,'contentHints'))throw new Error('host hints leaked');return {state:'ready',html:'ok',...(input.path==='explicit'?{contentType:'image'}:{})}},
  ` }));
  await rpc(runtime, 'details', { path: 'w' });
  assert.equal((await rpc(runtime, 'chapter', { path: 'c', work: 'w' })).contentType, 'video');
  assert.equal((await rpc(runtime, 'chapter', { path: 'c', work: 'w', contentHints: {} })).contentType, 'mixed');
  assert.equal((await rpc(runtime, 'chapter', { path: 'c', work: 'w', contentHints: { workContentType: 'novel' } })).contentType, 'novel');
  assert.equal((await rpc(runtime, 'chapter', { path: 'explicit', work: 'w', contentHints: { chapterContentType: 'video' } })).contentType, 'image');
  for (const contentHints of [
    null,
    [],
    { workContentType: 'bad' },
    { raw: true },
    { workContentType: 'novel', chapterContentType: 'video' },
    { workContentType: 'mixed', chapterContentType: 'novel' },
  ])
    await assert.rejects(rpc(runtime, 'chapter', { path: 'c', work: 'w', contentHints }));
});

test('host cancellation aborts an actual Node fetch/socket while an independent operation remains usable', { timeout: 5000 }, async t => {
  const arrived = deferred(), closed = deferred();
  const server = createServer((request, response) => {
    request.socket.once('close', () => closed.resolve());
    arrived.resolve();
    response.writeHead(200, { 'Content-Type': 'text/plain' }); response.write('partial');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const runtime = init();
  await runtime.load('fixture', v3Source({ manifest: { baseUrl, hostPermissions: [`${baseUrl}/*`] }, methods: `async search({ctx}){const response=await ctx.fetch(ctx.baseUrl+'/slow');await response.text();return {items:[],hasNextPage:false}}` }));
  const controller = new AbortController(), result = rpc(runtime, 'search', { query: '', page: 1 }, { signal: controller.signal });
  await arrived.promise; controller.abort();
  await assert.rejects(result, /abort|cancel/i); await closed.promise;
  assert.deepEqual(await rpc(runtime, 'homepage'), [{ type: 'popular' }]);
});

test('explicit host permissions restrict neither settings nor imported helper nor context fetch', async () => {
  const calls = [];
  const runtime = init({ fetch: async url => { calls.push(String(url)); return new Response('ok'); }, modules: capabilities => ({ '@fixture/helper': { fetch: capabilities.fetch } }) });
  await runtime.load('fixture', v3Source({ methods: `
    async getSettings({fetch}){await fetch('https://config.invalid/'); return []},
    async chapter({ctx}){await require('@fixture/helper').fetch('https://other.invalid/');await ctx.fetch('https://cdn.invalid/');return {state:'ready',html:'ok'}},
  ` }));
  await rpc(runtime, 'chapter', { path: 'chapter', work: 'w' });
  assert.deepEqual(calls, ['https://config.invalid/', 'https://config.invalid/', 'https://other.invalid/', 'https://cdn.invalid/']);
});

test('acknowledged activation is terminal even if its former UI caller cancels before observing completion', async () => {
  const storage = createMemoryStorage(), arrived = deferred(), release = deferred();
  let block = false;
  const runtime = init({ storage: { ...storage, async flush(key, admission) { const receipt = await storage.flush(key, admission); if (block && receipt?.hostState) { arrived.resolve(); await release.promise; } return receipt; } } });
  const code = v3Source({ methods: `async getSettings(){return [{type:'text',key:'edition',label:'Edition',defaultValue:'default',persistence:'until-update'}]}` });
  const controller = new AbortController();
  block = true;
  const activation = rpc(runtime, 'host.activationCommit', { code, artifactId: 'one', expectedArtifactId: null, transitionId: 't1' }, { signal: controller.signal });
  await arrived.promise;
  assert.equal(storage.getHostState('fixture').artifactId, 'one');
  controller.abort(); release.resolve(); await activation;
  block = false;
  assert.equal(storage.getHostState('fixture').artifactId, 'one');
  await rpc(runtime, 'settingSet', { storageKey: 'edition', value: 'after-ack' });
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'after-ack');
});

test('session delivery contains only its own committed snapshot and graceful close exposes default instead of another workflow', async () => {
  const seen = [], first = deferred(), ended = deferred();
  const runtime = init({ modules: { '@fixture/probe': { note(change) { seen.push(change); if (change.cause === 'session-end') ended.resolve(); else first.resolve(); } } } });
  await runtime.load('fixture', v3Source({ methods: `async getSettings(){return [{type:'text',key:'secret',label:'Secret',defaultValue:'default',persistence:'session'}]}`, registration: `events.on(NekoriEvents.SettingChange, change => require('@fixture/probe').note(change));` }));
  const a = await rpc(runtime, 'host.sessionBegin'), b = await rpc(runtime, 'host.sessionBegin');
  await rpc(runtime, 'settingSet', { storageKey: 'secret', value: 'A' }, a); await first.promise;
  await rpc(runtime, 'settingSet', { storageKey: 'secret', value: 'B' }, b);
  await rpc(runtime, 'host.sessionEnd', a); await ended.promise;
  assert.equal(seen[0].ctx.settings.secret, 'A');
  const end = seen.find(change => change.cause === 'session-end');
  assert.equal(end.ctx.settings.secret, 'default');
  assert.deepEqual(end.oldValue, { present: true, value: 'A' }); assert.deepEqual(end.newValue, { present: false });
  assert.equal((await rpc(runtime, 'settings', {}, b)).values.secret, 'B');
});

test('protected settings and accepted artifact survive plugin clearAll and are absent from PluginStorage', async () => {
  const storage = createMemoryStorage(), runtime = init({ storage });
  const code = v3Source({ methods: `async getSettings(){return [{type:'switch',key:'setting',label:'Setting',defaultValue:false}]},async chapter({ctx}){ctx.storage.clearAll();return {state:'ready',html:JSON.stringify(ctx.storage.getAllKeys())}}` });
  await rpc(runtime, 'host.activationCommit', { code, artifactId: 'one', expectedArtifactId: null, transitionId: 'one' });
  await rpc(runtime, 'settingSet', { storageKey: 'setting', value: true });
  assert.equal((await rpc(runtime, 'chapter', { path: 'c', work: 'w' })).html, '[]');
  assert.equal((await rpc(runtime, 'settings')).values.setting, true);
  assert.equal(storage.getHostState('fixture').artifactId, 'one');
});
