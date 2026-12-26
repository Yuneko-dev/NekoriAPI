import assert from 'node:assert/strict';
import test from 'node:test';
import { v3Source } from './plugin-fixtures.mjs';
import {
  drain,
  fetchingMethods,
  fixture,
  rpc,
} from './rate-limit-fixtures.mjs';

test('rolling quota and FIFO admission are shared across source operations', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    '[{permits:2,periodMs:100,intervalMs:25}]',
  );
  const pending = [
    rpc(runtime, 'search', { query: 'one', page: 1 }),
    rpc(runtime, 'chapter', { path: 'two', work: 'work' }),
    rpc(runtime, 'search', { query: 'three', page: 1 }),
    rpc(runtime, 'chapter', { path: 'four', work: 'work' }),
  ];
  await drain();
  assert.deepEqual(
    calls.map(call => call.at),
    [0],
  );
  await time.advance(24);
  assert.equal(calls.length, 1);
  await time.advance(1);
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 25],
  );
  await time.advance(74);
  assert.equal(calls.length, 2);
  await time.advance(1);
  await time.advance(25);
  await Promise.all(pending);
  assert.deepEqual(
    calls.map(call => [new URL(call.url).pathname, call.at]),
    [
      ['/one', 0],
      ['/two', 25],
      ['/three', 100],
      ['/four', 125],
    ],
  );
});

test('a queued request keeps the matched URL, headers and body from the time of the call', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    "[{permits:1,periodMs:100,match:url=>url.pathname.startsWith('/api/')?1:0}]",
    {
      methods: `async chapter({ctx}) {
        const url = new URL('/api/post', ctx.baseUrl);
        const init = {method:'POST', headers:{'X-Sample':'first'}, body:'original'};
        const response = ctx.fetch(url, init);
        url.pathname = '/different';
        init.method = 'PUT';
        init.headers['X-Sample'] = 'second';
        init.body = 'mutated';
        await response;
        return {state:'ready',html:'done'};
      },`,
    },
  );
  await rpc(runtime, 'search', { query: 'api/start', page: 1 });
  const queued = rpc(runtime, 'chapter', { path: 'post', work: 'book' });
  await drain();
  assert.equal(calls.length, 1);
  await time.advance(100);
  await queued;
  const posted = new Request(calls[1].input, calls[1].init);
  assert.equal(posted.url, 'https://example.org/api/post');
  assert.equal(posted.method, 'POST');
  assert.equal(posted.headers.get('X-Sample'), 'first');
  assert.equal(await posted.text(), 'original');
});

test('only the first matching rule applies and unmatched requests have no quota', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[
    {permits:1,periodMs:100,match:url=>url.pathname.startsWith('/limited')?1:0},
    {permits:10,periodMs:100,match:url=>url.pathname==='/limited-two'?1:0},
    {permits:1,periodMs:100,match:url=>url.pathname==='/other'?1:0},
  ]`,
  );
  await rpc(runtime, 'search', { query: 'limited-one', page: 1 });
  const queued = rpc(runtime, 'search', { query: 'limited-two', page: 1 });
  await rpc(runtime, 'search', { query: 'other', page: 1 });
  await Promise.all(
    ['free-one', 'free-two'].map(query =>
      rpc(runtime, 'search', { query, page: 1 }),
    ),
  );
  assert.deepEqual(
    calls.map(call => new URL(call.url).pathname),
    ['/limited-one', '/other', '/free-one', '/free-two'],
  );
  await time.advance(100);
  await queued;
  assert.equal(calls.at(-1).url, 'https://example.org/limited-two');
  assert.equal(calls.at(-1).at, 100);
});

test('default period is 1000ms and zero interval admits a burst without serializing fetch completion', async t => {
  let release;
  const held = new Promise(resolve => {
    release = resolve;
  });
  const { runtime, calls, time } = await fixture(t, '[{permits:2}]', {
    fetch: () => held.then(() => new Response('ok')),
  });
  const pending = ['one', 'two', 'three'].map(query =>
    rpc(runtime, 'search', { query, page: 1 }),
  );
  await drain();
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 0],
  );
  await time.advance(999);
  assert.equal(calls.length, 2);
  await time.advance(1);
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 0, 1000],
  );
  release();
  await Promise.all(pending);
});

test('each loaded plugin owns an independent quota', async t => {
  const { runtime, calls } = await fixture(t, '[{permits:1,periodMs:100}]');
  await runtime.load(
    'second',
    v3Source({
      manifest: { id: 'second' },
      methods: `rateLimits:[{permits:1,periodMs:100}],${fetchingMethods}`,
    }),
  );
  await Promise.all([
    rpc(runtime, 'search', { query: 'one', page: 1 }),
    runtime.call('plugin.search', { id: 'second', query: 'two', page: 1 }),
  ]);
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 0],
  );
});

test('unchanged accepted-artifact reattachment preserves the active request window', async t => {
  const { runtime, calls, time, code } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
  );
  await runtime.call('host.activationCommit', {
    id: 'fixture',
    code,
    artifactId: 'one',
    expectedArtifactId: null,
    transitionId: 'install-one',
  });
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  const source = runtime.get('fixture');
  await rpc(runtime, 'load', { code, artifactId: 'one' });
  assert.equal(runtime.get('fixture'), source);
  const next = rpc(runtime, 'search', { query: 'next', page: 1 });
  await drain();
  assert.equal(calls.length, 1);
  await time.advance(100);
  await next;
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 100],
  );
});
