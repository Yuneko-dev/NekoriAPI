import assert from 'node:assert/strict';
import test from 'node:test';

import init from '../src/index.ts';

test('LNReader short browse/search pages are delivered without probing another request', async () => {
  const runtime = init();
  await runtime.load('source', `
    const page = number => {
      if (number !== 1) throw new DOMException('fetch next explicitly', 'AbortError');
      return [{ path: '/book', name: 'Book' }];
    };
    module.exports.default = {
      id: 'source', name: 'Source', version: '1', site: 'https://example.org',
      popularNovels: page,
      searchNovels: (_query, number) => page(number),
      parseNovel: path => ({ name: 'Book', path, chapters: [] }),
      parseChapter: () => '<p>Book</p>',
    };
  `);
  const args = { id: 'source', page: 1, action: { type: 'popular' } };
  for (const [method, extra] of [
    ['plugin.homepageAction', {}],
    ['plugin.search', { query: 'Book' }],
  ]) {
    const list = await runtime.call(method, { ...args, ...extra });
    assert.deepEqual(list, {
      items: [{ path: '/book', title: 'Book' }],
      hasNextPage: true,
    });
    await assert.rejects(runtime.call(method, { ...args, ...extra, page: 2 }), /fetch next explicitly/);
  }
});
