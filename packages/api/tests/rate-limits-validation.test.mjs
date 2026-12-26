import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, rpc } from './rate-limit-fixtures.mjs';

import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('invalid static rules and factory outputs fail before source requests can dispatch', async () => {
  const invalid = [
    'null',
    '{}',
    '"invalid"',
    '[null]',
    '[{}]',
    '[{permits:0}]',
    '[{permits:-1}]',
    '[{permits:1.5}]',
    '[{permits:Number.MAX_SAFE_INTEGER+1}]',
    '[{permits:NaN}]',
    '[{permits:Infinity}]',
    '[{permits:1,periodMs:0}]',
    '[{permits:1,periodMs:-1}]',
    '[{permits:1,periodMs:0.5}]',
    '[{permits:1,periodMs:2147483648}]',
    '[{permits:1,periodMs:Infinity}]',
    '[{permits:1,intervalMs:-1}]',
    '[{permits:1,intervalMs:0.5}]',
    '[{permits:1,intervalMs:2147483648}]',
    '[{permits:1,intervalMs:NaN}]',
    '[{permits:1,match:true}]',
    '()=>null',
    '()=>({permits:1})',
    'async()=>[{permits:1}]',
  ];
  for (const rule of invalid) {
    let dispatched = 0;
    const runtime = init({
      fetch: async () => {
        dispatched++;
        return new Response('ok');
      },
    });
    await assert.rejects(
      runtime.load('fixture', v3Source({ methods: `rateLimits:${rule},` })),
      /rate.?limit|rule|permit|period|interval|match|array|function|synchronous/i,
      rule,
    );
    assert.equal(dispatched, 0, rule);
  }
});

test('match must return a boolean; throwing predicates fail without dispatch or quota admission', async t => {
  const { runtime, calls } = await fixture(
    t,
    `[
    {permits:1,match:url=>{if(url.pathname==='/throws') throw new Error('predicate failed'); return url.pathname==='/number'?1:false}},
  ]`,
  );
  await assert.rejects(
    rpc(runtime, 'search', { query: 'number', page: 1 }),
    /boolean|match|predicate/i,
  );
  await assert.rejects(
    rpc(runtime, 'search', { query: 'throws', page: 1 }),
    /predicate failed/,
  );
  await rpc(runtime, 'search', { query: 'unmatched', page: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.org/unmatched');
});
