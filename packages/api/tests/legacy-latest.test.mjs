import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';

const popular = { type: 'popular' };
const latest = { type: 'latest' };

async function load(id, version, fields = {}, branches = true) {
  const runtime = init();
  const code = [
    'module.exports.default = {',
    '  ...' + JSON.stringify({ id, version, name: id, site: 'https://source.invalid', ...fields }) + ',',
    '  async popularNovels(page, { showLatestNovels }) {',
    '    if (page !== 1) return [];',
    branches
      ? "    return [{ name: this.id, path: showLatestNovels ? '/latest' : '/popular' }];"
      : "    return [{ name: this.id, path: '/popular' }];",
    '  }',
    '};',
  ].join('\n');
  const source = await runtime.load(id, code);
  return { runtime, source };
}

test('legacy declarations select a single card independently of identity and version', async () => {
  for (const [id, version, minApiVersion] of [
    ['one-list', '1.0.0', 1],
    ['one-list', '1.0.1', 1],
    ['another-source', '2.0.0', 2],
  ]) {
    const { runtime, source } = await load(id, version, { supportsLatest: false, minApiVersion }, false);
    assert.deepEqual(await source.homepage(), [popular]);
    assert.deepEqual(await runtime.call('plugin.homepage', { id }), [popular]);
    await assert.rejects(source.homepageAction({ action: latest, page: 1 }), /does not declare/);
    const page = await source.homepageAction({ action: popular, page: 1 });
    assert.equal(page.items[0].path, '/popular');
    assert.equal(Object.hasOwn(source.metadata, 'supportsLatest'), false);
  }
});

test('legacy bundles without a false declaration keep Latest and its request flag', async () => {
  for (const fields of [{}, { supportsLatest: true }, { supportsLatest: 'false' }, { minApiVersion: 2 }]) {
    const { runtime, source } = await load('branching-source', '1.0.7', fields);
    assert.deepEqual(await runtime.call('plugin.homepage', { id: 'branching-source' }), [popular, latest]);
    const page = await source.homepageAction({ action: latest, page: 1 });
    assert.equal(page.items[0].path, '/latest');
    assert.equal(Object.hasOwn(source.metadata, 'supportsLatest'), false);
  }
});
