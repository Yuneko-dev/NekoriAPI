import assert from 'node:assert/strict';
import test from 'node:test';
import { drain, fixture, rpc } from './rate-limit-fixtures.mjs';

const search = (runtime, query, options) =>
  rpc(runtime, 'search', { query, page: 1 }, options);
const admissions = calls =>
  calls.map(call => [new URL(call.url).pathname, call.at]);

test('zero continues matching while numeric one and omitted match charge one', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[
    {permits:1,match:()=>0},
    {permits:2,periodMs:100,match:url=>url.pathname.startsWith('/unit')?1:0},
    {permits:2,periodMs:100},
  ]`,
  );
  await Promise.all(
    ['unit-one', 'unit-two', 'one', 'two'].map(query => search(runtime, query)),
  );
  const pending = ['unit-three', 'three'].map(query => search(runtime, query));
  await drain();
  assert.equal(calls.length, 4);
  await time.advance(100);
  await Promise.all(pending);
  assert.deepEqual(
    calls.map(call => call.at),
    [0, 0, 0, 0, 100, 100],
  );
});

test('mixed weights preserve FIFO across overlapping rolling expiries', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[
    {permits:5,periodMs:100,match:url=>url.pathname.includes('heavy')?4:1},
  ]`,
  );
  await search(runtime, 'heavy-first');
  await time.advance(25);
  await search(runtime, 'light-first');
  const heavy = search(runtime, 'heavy-next');
  const light = search(runtime, 'light-next');
  await time.advance(74);
  assert.equal(calls.length, 2);
  await time.advance(1);
  await heavy;
  assert.deepEqual(admissions(calls), [
    ['/heavy-first', 0],
    ['/light-first', 25],
    ['/heavy-next', 100],
  ]);
  await time.advance(24);
  assert.equal(calls.length, 3);
  await time.advance(1);
  await light;
  assert.deepEqual(admissions(calls).at(-1), ['/light-next', 125]);
});

test('cancelling a blocked heavy head immediately admits a lighter queued request', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[
    {permits:5,periodMs:100,match:url=>url.pathname.includes('heavy')?4:1},
  ]`,
  );
  await search(runtime, 'heavy-first');
  const controller = new AbortController();
  const heavy = assert.rejects(
    search(runtime, 'heavy-cancelled', { signal: controller.signal }),
    /abort|cancel/i,
  );
  const light = search(runtime, 'light-next');
  await time.advance(25);
  assert.equal(calls.length, 1);
  controller.abort();
  await Promise.all([heavy, light]);
  assert.deepEqual(admissions(calls), [
    ['/heavy-first', 0],
    ['/light-next', 25],
  ]);
  assert.equal(time.pending(), 0);
});

test('full-cost requests wait until enough staggered starts expire', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[{permits:4,periodMs:100,match:url=>url.pathname==='/heavy'?4:1}]`,
  );
  await search(runtime, 'light-first');
  await time.advance(25);
  await search(runtime, 'light-second');
  const heavy = search(runtime, 'heavy');
  await time.advance(75);
  assert.equal(calls.length, 2);
  await time.advance(24);
  assert.equal(calls.length, 2);
  await time.advance(1);
  await heavy;
  assert.deepEqual(admissions(calls), [
    ['/light-first', 0],
    ['/light-second', 25],
    ['/heavy', 125],
  ]);
});

test('unload rejects the weighted queue without admitting a lighter successor', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[{permits:5,periodMs:100,match:url=>url.pathname.includes('heavy')?4:1}]`,
  );
  await search(runtime, 'heavy-first');
  const heavy = assert.rejects(
    search(runtime, 'heavy-next'),
    /abort|cancel|closed|unload/i,
  );
  const light = assert.rejects(
    search(runtime, 'light-next'),
    /abort|cancel|closed|unload/i,
  );
  await drain();
  assert.equal(calls.length, 1);
  await runtime.remove('fixture');
  await Promise.all([heavy, light]);
  await drain();
  assert.deepEqual(admissions(calls), [['/heavy-first', 0]]);
  assert.equal(time.pending(), 0);
  await time.advance(1000);
  assert.equal(calls.length, 1);
});

test('safe integer weights use bounded admission records instead of per-permit allocation', async t => {
  const { runtime, calls, time } = await fixture(
    t,
    `[
    {permits:Number.MAX_SAFE_INTEGER,periodMs:100,
      match:url=>url.pathname==='/heavy'?Number.MAX_SAFE_INTEGER-1:1},
  ]`,
  );
  await search(runtime, 'heavy');
  await time.advance(25);
  await search(runtime, 'light');
  const queued = search(runtime, 'next');
  await time.advance(74);
  assert.equal(calls.length, 2);
  assert.equal(time.pending(), 1);
  await time.advance(1);
  await queued;
  assert.deepEqual(admissions(calls), [
    ['/heavy', 0],
    ['/light', 25],
    ['/next', 100],
  ]);
});
