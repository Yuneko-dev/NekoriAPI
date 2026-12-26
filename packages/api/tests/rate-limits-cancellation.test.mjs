import assert from 'node:assert/strict';
import test from 'node:test';
import { drain, fixture, rpc } from './rate-limit-fixtures.mjs';

test('queued cancellation removes its ticket without consuming a later permit', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
  );
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  const controller = new AbortController();
  const cancelled = assert.rejects(
    rpc(
      runtime,
      'search',
      { query: 'cancelled', page: 1 },
      { signal: controller.signal },
    ),
    /abort|cancel/i,
  );
  const next = rpc(runtime, 'search', { query: 'next', page: 1 });
  await drain();
  controller.abort();
  await cancelled;
  await time.advance(100);
  await next;
  assert.deepEqual(
    calls.map(call => [new URL(call.url).pathname, call.at]),
    [
      ['/first', 0],
      ['/next', 100],
    ],
  );
  await time.advance(1000);
  assert.equal(calls.length, 2);
});

test('unload rejects queued requests and reload starts with a fresh quota', async t => {
  const { runtime, calls, time, code } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
  );
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  const cancelled = assert.rejects(
    rpc(runtime, 'search', { query: 'stale', page: 1 }),
    /abort|cancel|closed|unload/i,
  );
  await drain();
  await runtime.remove('fixture');
  await cancelled;
  assert.equal(time.pending(), 0);
  await runtime.load('fixture', code);
  await rpc(runtime, 'search', { query: 'fresh', page: 1 });
  await time.advance(1000);
  assert.deepEqual(
    calls.map(call => new URL(call.url).pathname),
    ['/first', '/fresh'],
  );
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 0],
  );
});

test('unload aborts dispatched requests as well as queued admissions', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
    {
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => reject(new Error('fetch aborted')),
            { once: true },
          );
        }),
    },
  );
  const active = assert.rejects(
    rpc(runtime, 'search', { query: 'active', page: 1 }),
    /abort|cancel|closed/i,
  );
  await drain();
  const queued = assert.rejects(
    rpc(runtime, 'search', { query: 'queued', page: 1 }),
    /abort|cancel|closed/i,
  );
  await drain();
  assert.equal(calls.length, 1);
  await runtime.remove('fixture');
  await Promise.all([active, queued]);
  assert.equal(time.pending(), 0);
  assert.equal(calls[0].init.signal.aborted, true);
  await time.advance(1000);
  assert.equal(calls.length, 1);
});

test('paced fetch preserves the Request, body, headers and inherited init receiver', async t => {
  let request, options;
  const { runtime, calls, time } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
    {
      bindings: {
        modules: {
          '@fixture/probe': {
            capture(input, init) {
              request = input;
              options = init;
            },
          },
        },
      },
      methods: `async chapter({ctx}) {
      const input=new Request(ctx.baseUrl+'/post',{method:'POST',body:'original',headers:{'X-Input':'yes'}});
      const init=Object.create({get headers(){if(this!==init) throw new Error('receiver lost'); return {'X-Override':'yes'}}});
      Object.defineProperty(init,'body',{value:'override'});
      require('@fixture/probe').capture(input,init);
      await ctx.fetch(input,init);
      return {state:'ready',html:'done'};
    },`,
    },
  );
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  const next = rpc(runtime, 'chapter', { path: 'post', work: 'work' });
  await time.advance(100);
  await next;
  const posted = new Request(calls[1].input, calls[1].init);
  assert.equal(posted.url, request.url);
  assert.equal(posted.method, 'POST');
  assert.equal(await posted.text(), 'override');
  assert.equal(posted.headers.get('X-Override'), options.headers['X-Override']);
  assert.equal(posted.headers.has('X-Input'), false);
  assert.equal(await request.text(), 'original');
  assert.equal(request.headers.get('X-Input'), 'yes');
});

test('a Request signal cancelled while queued never reaches fetch', async t => {
  let abort;
  const { runtime, calls, time } = await fixture(
    t,
    '[{permits:1,periodMs:100}]',
    {
      bindings: {
        modules: {
          '@fixture/probe': {
            capture(controller) {
              abort = () => controller.abort();
            },
          },
        },
      },
      methods: `async chapter({ctx}) {
      const controller=new AbortController();
      require('@fixture/probe').capture(controller);
      await ctx.fetch(new Request(ctx.baseUrl+'/cancelled',{signal:controller.signal}));
      return {state:'ready',html:'done'};
    },`,
    },
  );
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  const cancelled = assert.rejects(
    rpc(runtime, 'chapter', { path: 'cancelled', work: 'book' }),
    /abort|cancel/i,
  );
  await drain();
  abort();
  await cancelled;
  await time.advance(1000);
  assert.equal(calls.length, 1);
});
