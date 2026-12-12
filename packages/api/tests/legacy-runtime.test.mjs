import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { legacySource } from './plugin-fixtures.mjs';

for (const version of [undefined, 1, 2]) {
  test(`production legacy adapter preserves LNReader/API ${version ?? 'legacy'} getters, receivers, browse defaults and raw paths`, async () => {
    const warnings = [];
    const runtime = init({ warn: message => warnings.push(message) });
    await runtime.load('legacy', legacySource(version));
    assert.equal(runtime.get('legacy').name, 'Legacy legacy');
    const result = await runtime.call('plugin.popularNovels', { id: 'legacy', page: 8 });
    assert.equal(result.novels[0].path, '//raw/#legacy');
    assert.deepEqual(await runtime.call('plugin.storageGet', { id: 'legacy', storageKey: 'browse' }), {
      page: 9, receiver: 'legacy', optional: 'undefined',
      options: { showLatestNovels: false, filters: { title: { type: 'Text', value: 'default' } } },
    });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /unknown module/);
    assert.equal(await runtime.resolveUrl('legacy', '//raw/#legacy', true), '//raw/#legacy');
    assert.equal(await runtime.resolveUrl('legacy', '/raw//opaque#legacy', true), 'https://legacy.example/base|/raw//opaque#legacy|true');
    const chapter = await runtime.call('plugin.parseChapter', { id: 'legacy', path: '//c/#raw' });
    assert.equal(chapter.html, '<p>legacy</p>');
    assert.equal(chapter.type, 'novel');
  });
}

test('failed legacy operations flush writes before rejecting and default storage survives reload', async () => {
  const runtime = init({ warn() {} });
  await runtime.load('legacy', legacySource());
  await assert.rejects(runtime.call('plugin.parseChapter', { id: 'legacy', path: 'fail' }), /expected failure/);
  await runtime.remove('legacy');
  await runtime.load('legacy', legacySource());
  assert.equal(await runtime.call('plugin.storageGet', { id: 'legacy', storageKey: 'beforeError' }), 'fail');
});

test('runtime instances and inspect keys isolate pending storage', async () => {
  const live = init({ warn() {} }), other = init({ warn() {} });
  await live.load('legacy', legacySource());
  await live.load('legacy', legacySource(), 'inspect:legacy');
  await other.load('legacy', legacySource());
  await live.call('plugin.storageSet', { id: 'legacy', storageKey: 'setting', value: 'installed' });
  await live.call('plugin.storageSet', { id: 'legacy', key: 'inspect:legacy', storageKey: 'setting', value: 'candidate' });
  assert.equal(await live.call('plugin.storageGet', { id: 'legacy', storageKey: 'setting' }), 'installed');
  assert.equal(await other.call('plugin.storageGet', { id: 'legacy', storageKey: 'setting' }), undefined);
  await live.remove('inspect:legacy');
  assert.equal(await live.call('plugin.storageGet', { id: 'legacy', storageKey: 'setting' }), 'installed');
  await live.remove('legacy');
  await live.load('legacy', legacySource());
  assert.equal(await live.call('plugin.storageGet', { id: 'legacy', storageKey: 'setting' }), 'installed');
});

test('legacy storage expiry uses absolute milliseconds and raw metadata keeps Date values', async () => {
  const runtime = init({ warn() {} });
  await runtime.load('legacy', legacySource());
  const code = legacySource().replace("id='legacy';", `id='legacy';
    async expiry() {
      storage.set('past', 'gone', Date.now()-1);
      storage.set('future', {nested:null}, Date.now()+60000);
      const meta=storage.get('future',true);
      return {past:storage.get('past'),created:meta.created instanceof Date,expires:meta.expires instanceof Date,nested:meta.value.nested};
    }`);
  await runtime.load('legacy', code);
  assert.deepEqual(await runtime.evaluate('legacy', 'plugin.expiry()'), { past: undefined, created: true, expires: true, nested: null });
});

test('legacy version routing rejects malformed and unsupported minApiVersion', async () => {
  for (const value of ['0', '1.5', '4', '"2"', 'null']) {
    const runtime = init({ warn() {} });
    const source = legacySource(1).replace('minApiVersion=1', `minApiVersion=${value}`);
    await assert.rejects(runtime.load('legacy', source), /API|version/i);
  }
});
