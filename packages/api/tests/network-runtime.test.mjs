import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('production context uses bound standard fetch, reads real HTTP bodies, and revokes storage after completion', { timeout: 5000 }, async t => {
  const requests = [];
  let slowArrived;
  const slowRequest = new Promise(resolve => { slowArrived = resolve; });
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/slow') { slowArrived(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ path: req.url }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const captured = [];
  let fetchCalls = 0;
  let requestController;
  const storage = createMemoryStorage();
  const runtime = init({
    storage,
    fetch: (url, options) => { fetchCalls++; return fetch(url, options); },
    modules: { '@fixture/probe': {
      capture(ctx) { captured.push(ctx); },
      controller(value) { requestController = value; },
    } },
  });
  await runtime.load('fixture', v3Source({
    manifest: { baseUrl: base, hostPermissions: ['http://127.0.0.1/*'] },
    methods: `rateLimits:[{permits:1,periodMs:25,match:url=>url.hostname==='127.0.0.1'?1:0}],
    async search({ctx,query,page}) {
      require('@fixture/probe').capture(ctx);
      ctx.storage.set('last',query);
      const controller=new AbortController();
      require('@fixture/probe').controller(controller);
      const response=await ctx.fetch(ctx.baseUrl+'/'+query,{signal:controller.signal});
      const body=await response.json();
      return {items:[{path:body.path,title:'HTTP'}],hasNextPage:false};
    },`,
  }));
  const page = await runtime.call('plugin.search', { id: 'fixture', query: 'one', page: 7 });
  assert.equal(page.items[0].path, '/one');
  assert.equal(fetchCalls, 1);
  assert.throws(() => captured[0].storage.get('last'), /cancel|abort|clos|complet/i);
  const abortedRequest = assert.rejects(runtime.call('plugin.search', { id: 'fixture', query: 'slow', page: 1 }), /abort/i);
  await slowRequest;
  requestController.abort();
  await abortedRequest;
  assert.equal(storage.module('fixture').storage.get('last'), 'slow');
  const after = await runtime.call('plugin.search', { id: 'fixture', query: 'after', page: 1 });
  assert.equal(after.items[0].path, '/after');
  assert.deepEqual(requests, ['/one', '/slow', '/after']);
});

test('paced fetch sends the original multipart boundary and streams a Request body once', { timeout: 5000 }, async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.headers['content-type']);
    req.pipe(res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const runtime = init();
  const source = await runtime.load('fixture', v3Source({
    manifest: { baseUrl: `http://127.0.0.1:${server.address().port}` },
    methods: `rateLimits:[{permits:1,periodMs:25}],
      async chapter({ctx}) {
        const form = new FormData();
        form.append('name', 'Nekori');
        const text = new Request(ctx.baseUrl, {method:'POST',body:'reader'});
        const [first, second] = await Promise.all([
          ctx.fetch(ctx.baseUrl, {method:'POST',body:form}),
          ctx.fetch(text),
        ]);
        return {state:'ready',html:(await first.formData()).get('name')+' '+await second.text()};
      },`,
  }));
  const chapter = await source.chapter({ path: 'post', work: 'work' });
  assert.equal(chapter.html, 'Nekori reader');
});
