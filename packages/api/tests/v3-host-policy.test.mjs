import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { createMemoryStorage } from '../src/runtime/memory-storage.ts';
import { legacySource, v3Source } from './plugin-fixtures.mjs';

const activate = (runtime, artifactId, expectedArtifactId = null) =>
  runtime.call('host.activationCommit', {
    id: 'fixture', code: v3Source(), artifactId, expectedArtifactId, transitionId: 'accept:' + artifactId,
  });

test('an opt-in V3 host rejects raw legacy code before the adapter for all load paths', async () => {
  for (const format of [undefined, 1, 2]) {
    const code = legacySource(format);
    const runtime = init({ v3Only: true, warn() {} });
    const error = /Unsupported plugin API version/;
    await assert.rejects(runtime.load('legacy', code), error);
    await assert.rejects(runtime.call('plugin.load', { id: 'legacy', code, key: 'inspect:bundle' }), error);
    await assert.rejects(runtime.call('host.activationCommit', {
      id: 'legacy', code, artifactId: 'a', expectedArtifactId: null, transitionId: 't',
    }), error);
    assert.throws(() => runtime.get('legacy'), /not loaded/);
    assert.equal((await init({ warn() {} }).load('legacy', code)).metadata.apiVersion, 3);
    assert.equal((await runtime.load('fixture', v3Source())).metadata.apiVersion, 3);
  }
});

test('a cold activation validates the persisted predecessor without relaxing ordinary loads', async () => {
  const storage = createMemoryStorage();
  const first = init({ storage });
  await activate(first, 'a');
  await first.remove('fixture');
  await assert.rejects(init({ storage }).load('fixture', v3Source()), /verified load attachment/);
  await assert.rejects(activate(init({ storage }), 'b', 'stale'), /predecessor changed/);
  const next = init({ storage });
  await activate(next, 'b', 'a');
  await next.remove('fixture');
  await assert.rejects(init({ storage }).load('fixture', v3Source(), 'fixture', true, { artifactId: 'a' }), /does not match/);
  await init({ storage }).load('fixture', v3Source(), 'fixture', true, { artifactId: 'b' });
});

test('host cookie factory enforces the current source policy and closes with it', async () => {
  let cookies, reads = 0;
  const runtime = init({ v3Only: true, capabilities: { enforceHostPermissions: true }, modules: ({ createCookies }) => {
    cookies = createCookies({ async readArray() { reads++; return []; } });
    return { '@nekori/cookie': cookies };
  } });
  await runtime.load('fixture', v3Source());
  await assert.rejects(cookies.get('https://other.org/'));
  assert.deepEqual(await cookies.get('https://example.org/'), {});
  await runtime.remove('fixture');
  await assert.rejects(cookies.get('https://example.org/'));
  assert.equal(reads, 1);
});
