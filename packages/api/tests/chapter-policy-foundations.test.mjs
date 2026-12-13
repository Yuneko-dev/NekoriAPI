import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { content, homepage } from '../src/runtime/canonical-output.ts';
import { validateChapterResult, validateHomepage } from '../src/schema/content.ts';
import { v3Source } from './plugin-fixtures.mjs';

test('null and absent origin are default shape and omitted from canonical outgoing content', () => {
  for (const patch of [{}, { origin: undefined }, { origin: null }]) {
    const input = { state: 'ready', html: '<p>body</p>', ...patch };
    assert.doesNotThrow(() => validateChapterResult(input));
    const result = content(input);
    assert.deepEqual(result, { state: 'ready', html: '<p>body</p>' });
    assert.equal(Object.hasOwn(result, 'origin'), false);
  }
});

test('explicit chapter origins remain strict canonical HTTP(S), without coercing or echoing authored data', () => {
  for (const origin of ['https://example.org', 'http://example.org:8080', 'https://xn--bcher-kva.example', 'http://[::1]:8080']) {
    assert.deepEqual(content({ state: 'ready', html: 'body', origin }), { state: 'ready', html: 'body', origin });
  }
  let coerced = false;
  const objectOrigin = { toString() { coerced = true; return 'https://example.org'; } };
  for (const origin of ['', 'null', 'https://EXAMPLE.org', 'https://example.org/', 'https://example.org:443',
    'https://example.org/path', 'https://example.org?secret=value', 'https://user:secret@example.org',
    'file:///private', 'data:text/plain,secret', 'secret invalid URL', objectOrigin, 1, false]) {
    assert.throws(() => content({ state: 'ready', html: 'body', origin }), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes('secret'), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
  assert.equal(coerced, false);
});

test('origin/script bytes project only strict scalar fields, not author graphs or unrelated getters', () => {
  const script = '\ufeff\r\nwindow.example = "<raw>";\n// bytes  ';
  const raw = { state: 'ready', html: '<p>body</p>', origin: 'https://example.org', injectDocumentStartJavaScript: script,
    raw: { secret: true }, compatibility: { secret: true } };
  Object.defineProperty(raw, 'unknown', { get() { throw new Error('unknown getter ran'); } });
  const result = content(raw);
  assert.deepEqual(result, { state: 'ready', html: '<p>body</p>', origin: 'https://example.org', injectDocumentStartJavaScript: script });
  assert.notEqual(result, raw);
  assert.equal(result.injectDocumentStartJavaScript, script);
  raw.injectDocumentStartJavaScript = 'changed';
  assert.equal(result.injectDocumentStartJavaScript, script);
  for (const patch of [{ origin: { secret: true } }, { injectDocumentStartJavaScript: { secret: true } }])
    assert.throws(() => content({ state: 'ready', html: 'body', ...patch }));
});

test('origin validation snapshots one scalar read instead of coercing a later getter value', () => {
  let reads = 0;
  const raw = { state: 'ready', html: 'body', get origin() {
    return ++reads === 1 ? 'https://example.org' : { secret: true };
  } };
  assert.doesNotThrow(() => validateChapterResult(raw));
  assert.equal(reads, 1);
  reads = 0;
  assert.equal(content(raw).origin, 'https://example.org');
  assert.equal(reads, 1);
});

test('checkpoint restrictions and script-only data shape remain unchanged without claiming host execution', () => {
  assert.doesNotThrow(() => validateChapterResult({ state: 'ready', injectDocumentStartJavaScript: 'window.produce()' }));
  const result = content({ state: 'checkpoint', origin: null, message: 'Interact', noCache: true, noPrefetch: true });
  assert.deepEqual(result, { state: 'checkpoint', message: 'Interact', noCache: true, noPrefetch: true });
  assert.throws(() => content({ state: 'checkpoint', message: 'Interact', noCache: false, noPrefetch: true }));
  assert.throws(() => content({ state: 'ready', html: ' ', injectDocumentStartJavaScript: ' ' }));
});

test('empty homepages are legitimate and ordered custom/ordinary entries project only returned descriptors', async () => {
  assert.doesNotThrow(() => validateHomepage([]));
  assert.deepEqual(homepage([]), []);
  const entries = [{ type: 'custom', title: 'First', value: 'first', unknown: 'discard' }, { type: 'latest' }];
  assert.deepEqual(homepage(entries), [{ type: 'custom', title: 'First', value: 'first' }, { type: 'latest' }]);
  assert.throws(() => validateHomepage([{ type: 'popular' }, { type: 'popular' }]), /Duplicate/);
  assert.throws(() => validateHomepage([{ type: 'custom', title: ' ', value: 'x' }]));
  const runtime = init();
  const source = await runtime.load('fixture', v3Source({ methods: 'async renderHomepage(){return []},' }));
  assert.deepEqual(await source.homepage(), []);
  assert.deepEqual(await runtime.call('plugin.homepage', { id: 'fixture' }), []);
  await assert.rejects(runtime.call('plugin.homepageAction', { id: 'fixture', action: { type: 'popular' }, page: 1 }), /does not declare/);
});

test('both public handles and RPC authorize explicit chapter origins from the same host policy', async () => {
  const runtime = init({ capabilities: { enforceHostPermissions: true } });
  const build = mirror => v3Source({
    manifest: { hostPermissions: [] },
    methods: 'async resolveBaseUrl(){return "' + mirror + '/books"},' +
      'async chapter({path}) {return {state:"ready",html:"body",origin:path === "default" ? null : path};},',
  });
  const load = code => runtime.load('fixture', code);
  const fromRpc = path => runtime.call('plugin.chapter', { id: 'fixture', path, work: 'work' });
  const mirror = 'https://mirror.example.org:8080';
  const fresh = 'https://fresh.example.org';
  const source = await load(build(mirror));
  const capabilities = await runtime.call('host.capabilities', { id: 'fixture' });
  assert.deepEqual(capabilities.requestPolicy.rules.map(rule => rule.host), ['example.org', 'mirror.example.org']);
  for (const chapter of [fromRpc, path => source.chapter({ path, work: 'work' })]) {
    for (const origin of ['https://example.org', mirror]) {
      assert.equal((await chapter(origin)).origin, origin);
    }
    assert.equal(Object.hasOwn(await chapter('default'), 'origin'), false);
    await assert.rejects(chapter(fresh), /Host permission denied/);
    await assert.rejects(chapter('https://mirror.example.org'), /Host permission denied/);
  }
  await load(build(fresh));
  await assert.rejects(fromRpc(mirror), /Host permission denied/);
  assert.equal((await fromRpc(fresh)).origin, fresh);
  assert.equal((await fromRpc('https://example.org')).origin, 'https://example.org');
});

test('script-only chapters require a capable host and a separately authorized explicit origin', async () => {
  const code = v3Source({
    manifest: { hostPermissions: ['https://cdn.example.org/*'] },
    methods: 'async chapter({path}) {return {state:"ready",origin:path,injectDocumentStartJavaScript:"window.produce()"};},',
  });
  const path = 'https://cdn.example.org';
  const blocked = await init().load('fixture', code);
  await assert.rejects(blocked.chapter({ path, work: 'work' }), /does not support document-start/);
  const source = await init({ capabilities: { documentStartJavaScript: true, enforceHostPermissions: true } }).load('fixture', code);
  const chapter = await source.chapter({ path, work: 'work' });
  assert.equal(chapter.origin, path);
  assert.equal(chapter.html, '');
  assert.equal(chapter.injectDocumentStartJavaScript, 'window.produce()');
  await assert.rejects(source.chapter({ path: 'https://denied.example', work: 'work' }), /Host permission denied/);
});


test('default and disabled enforcement preserve undeclared chapter origins through public handles and RPC', async () => {
  for (const enforceHostPermissions of [undefined, false]) {
    const runtime = init({ capabilities: { enforceHostPermissions } });
    const source = await runtime.load('fixture', v3Source({ manifest: { hostPermissions: [] },
      methods: 'async chapter(){return {state:"ready",html:"body",origin:"https://other.example.net"};},' }));
    assert.equal((await source.chapter({ path: 'chapter', work: 'work' })).origin, 'https://other.example.net');
    assert.equal((await runtime.call('plugin.chapter', { id: 'fixture', path: 'chapter', work: 'work' })).origin,
      'https://other.example.net');
    await runtime.remove('fixture');
  }
});
