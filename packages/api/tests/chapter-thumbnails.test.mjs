import assert from 'node:assert/strict';
import test from 'node:test';
import init, { normalizeThumbnailAspectRatio } from '../src/index.ts';
import { validateChapter, validateDetails } from '../src/sdk.ts';
import { v3Source } from './plugin-fixtures.mjs';

const chapter = { path: '//chapter/#raw', title: 'Chapter', cover: '/thumb.webp' };
const details = { path: '//work/#raw', title: 'Work', layout: 'flat', chapters: [chapter] };

test('thumbnail ratios default to square and clamp to the shared Mihon display bounds', () => {
  assert.equal(normalizeThumbnailAspectRatio(), 1);
  assert.equal(normalizeThumbnailAspectRatio(1.78), 1.78);
  assert.equal(normalizeThumbnailAspectRatio(0.1), 0.5);
  assert.equal(normalizeThumbnailAspectRatio(8), 2);
  for (const value of [0, -1, NaN, Infinity, null, '1'])
    assert.throws(() => normalizeThumbnailAspectRatio(value));
});

test('chapter validation requires a cover for an explicitly declared valid ratio', () => {
  validateChapter(chapter);
  validateChapter({ ...chapter, coverAspectRatio: 1.5 });
  assert.throws(() => validateChapter({ ...chapter, cover: undefined, coverAspectRatio: 1 }));
  for (const value of [0, -1, NaN, Infinity, null, '1'])
    assert.throws(() => validateChapter({ ...chapter, coverAspectRatio: value }));
});

test('banner is optional nullable work metadata and does not accept arbitrary objects', () => {
  for (const banner of [undefined, null, 'https://example.org/banner.webp'])
    validateDetails({ ...details, banner });
  for (const banner of [1, {}, []]) assert.throws(() => validateDetails({ ...details, banner }));
});

test('runtime preserves banner and thumbnail ratios through details and lazy chapter pages', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `
    details({path}) { return {path,title:'Work',banner:'https://example.org/banner.webp',layout:'paged',totalPages:2,chapters:[{path:'//c/#raw',title:'One',cover:'/one.webp',coverAspectRatio:4,extra:'private'}]}; },
    getChapterPage() { return {chapters:[{path:'//c2/#raw',title:'Two',cover:'/two.webp',coverAspectRatio:0.25}]}; },
  ` }));
  const source = runtime.get('fixture');
  const result = await source.details({ path: '//work/#raw' });
  assert.equal(result.banner, 'https://example.org/banner.webp');
  assert.equal(result.path, '//work/#raw');
  assert.equal(result.chapters[0].coverAspectRatio, 2);
  assert.equal(result.chapters[0].extra, undefined);
  const page = await source.getChapterPage({ path: '//work/#raw', page: 2 });
  assert.equal(page.chapters[0].coverAspectRatio, 0.5);
  await runtime.remove('fixture');
});

test('runtime preserves an explicit banner clear and leaves old chapter payloads unchanged', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `
    details({path}) { return {path,title:'Work',banner:null,layout:'flat',chapters:[{path:'c',title:'One',cover:'/one.webp'}]}; },
  ` }));
  const result = await runtime.get('fixture').details({ path: 'work' });
  assert.equal(result.banner, null);
  assert.equal(Object.hasOwn(result.chapters[0], 'coverAspectRatio'), false);
  await runtime.remove('fixture');
});
