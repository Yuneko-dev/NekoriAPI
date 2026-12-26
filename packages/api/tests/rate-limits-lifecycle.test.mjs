import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';
import { clock, drain, fixture, rpc } from './rate-limit-fixtures.mjs';

test('static rules govern initial getSettings network requests during bootstrap', async t => {
  const time = clock(t),
    calls = [];
  const runtime = init({
    fetch(input) {
      calls.push({ input, at: time.now() });
      return Promise.resolve(new Response('ok'));
    },
  });
  const loaded = runtime.load(
    'fixture',
    v3Source({
      methods: `
    rateLimits:[{permits:1,periodMs:100}],
    async getSettings(ctx) {
      await Promise.all([ctx.fetch(ctx.defaultBaseUrl+'/first'),ctx.fetch(ctx.defaultBaseUrl+'/second')]);
      return [];
    },
  `,
    }),
  );
  await drain();
  assert.deepEqual(
    calls.map(call => call.at),
    [0],
  );
  await time.advance(99);
  assert.equal(calls.length, 1);
  await time.advance(1);
  await loaded;
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 100],
  );
});

test('factory runs once after settings and base resolution, never during inspect or metadata, until reload', async t => {
  clock(t);
  const factories = [],
    lifecycle = [];
  const runtime = init({
    fetch: async () => new Response('ok'),
    modules: {
      '@fixture/probe': {
        settings() {
          lifecycle.push('settings');
        },
        resolve() {
          lifecycle.push('resolve');
        },
        factory(value) {
          lifecycle.push('factory');
          factories.push(value);
        },
      },
    },
  });
  const code = v3Source({
    methods: `
    async getSettings() {
      require('@fixture/probe').settings();
      return [{type:'switch',key:'mirror',label:'Mirror',defaultValue:false}];
    },
    async resolveBaseUrl({settings,defaultUrl}) {
      require('@fixture/probe').resolve();
      return settings.mirror?'https://mirror.example.org':defaultUrl;
    },
    rateLimits(input) {
      require('@fixture/probe').factory(input);
      return [{permits:input.settings.mirror?2:1}];
    },
  `,
  });
  await runtime.load('fixture', code, 'inspect:fixture');
  assert.deepEqual(factories, []);
  const inspected = runtime.get('inspect:fixture').metadata;
  assert.equal('rateLimits' in inspected, false);
  await runtime.remove('inspect:fixture');
  lifecycle.length = 0;
  await runtime.load('fixture', code);
  assert.deepEqual(lifecycle.slice(0, 3), ['settings', 'resolve', 'factory']);
  assert.deepEqual(factories, [
    { settings: { mirror: false }, baseUrl: 'https://example.org' },
  ]);
  await rpc(runtime, 'settingSet', { storageKey: 'mirror', value: true });
  const [metadata] = await Promise.all([
    rpc(runtime, 'metadata'),
    rpc(runtime, 'search', { query: 'first', page: 1 }),
    rpc(runtime, 'chapter', { path: 'one', work: 'book' }),
  ]);
  assert.equal(factories.length, 1);
  assert.equal('rateLimits' in metadata, false);
  assert.equal('rateLimits' in runtime.get('fixture'), false);
  assert.deepEqual(factories[0].settings, { mirror: false });
  await runtime.remove('fixture');
  await runtime.load('fixture', code);
  assert.deepEqual(factories, [
    { settings: { mirror: false }, baseUrl: 'https://example.org' },
    { settings: { mirror: true }, baseUrl: 'https://mirror.example.org' },
  ]);
});

test('factory output keeps its original quota after a setting changes', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    '({settings})=>[{permits:settings.fast?10:1,periodMs:100}]',
    {
      methods: `async getSettings(){return [{type:'switch',key:'fast',label:'Fast',defaultValue:false}]},`,
    },
  );
  await rpc(runtime, 'search', { query: 'first', page: 1 });
  await rpc(runtime, 'settingSet', { storageKey: 'fast', value: true });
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
