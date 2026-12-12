import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { normalizeCatalogMetadata } from '../src/catalog/metadata.ts';
import { snapshotMetadata } from '../src/runtime/source-metadata.ts';
import { validateManifest } from '../src/schema/manifest.ts';
import { v3Source } from './plugin-fixtures.mjs';

const runtimeMetadata = patch => ({
  apiVersion: 3, id: 'source', name: 'Historical source', version: 'nightly / historical',
  baseUrl: 'local-library://raw//work?q=a#part', defaultContentType: 'novel',
  contentWarning: 0, imageRequestInit: { headers: {} }, ...patch,
});
const manifest = patch => ({
  apiVersion: 3, id: 'source', name: 'Source', version: '3.0.0', baseUrl: 'https://example.org',
  assets: { icon: 'icon.png' }, lang: 'English', ...patch,
});

test('author declarations are optional while explicit empty, null and malformed remain distinct', () => {
  assert.doesNotThrow(() => validateManifest(manifest()));
  assert.doesNotThrow(() => validateManifest(manifest({ hostPermissions: [] })));
  assert.doesNotThrow(() => validateManifest(manifest({ hostPermissions: ['https://*.bücher.example:443/ignored/path'] })));
  for (const hostPermissions of [null, {}, 'https://example.org/*', [null], ['*://example.org:443/*']])
    assert.throws(() => validateManifest(manifest({ hostPermissions })));
});

test('declared metadata permissions are recursively detached, indexed, readonly and whitelisted', () => {
  const declared = ['https://example.org/private/*'];
  declared.map = declared[Symbol.iterator] = () => { throw new Error('authored array helper ran'); };
  Object.defineProperty(declared, 'secret', { get() { throw new Error('unknown getter ran'); } });
  const raw = runtimeMetadata({ hostPermissions: declared, unknown: { private: true } });
  const result = snapshotMetadata(raw);
  assert.deepEqual(result.hostPermissions, ['https://example.org/private/*']);
  assert.equal(Object.isFrozen(result.hostPermissions), true);
  assert.equal(Object.getPrototypeOf(result.hostPermissions), Array.prototype);
  assert.notEqual(result.hostPermissions, declared);
  assert.equal(result.unknown, undefined);
  assert.equal(result.hostPermissions.secret, undefined);
  assert.throws(() => { result.hostPermissions[0] = '<all_urls>'; }, TypeError);
  declared[0] = '<all_urls>';
  assert.equal(result.hostPermissions[0], 'https://example.org/private/*');
  assert.equal(Object.isFrozen(declared), false);
  assert.equal(raw.baseUrl, 'local-library://raw//work?q=a#part');
});

test('historical metadata has no invented declaration and explicit empty survives resnapshot', () => {
  const absent = snapshotMetadata(runtimeMetadata());
  assert.equal(Object.hasOwn(absent, 'hostPermissions'), false);
  const empty = snapshotMetadata(runtimeMetadata({ hostPermissions: [] }));
  assert.deepEqual(empty.hostPermissions, []);
  const again = snapshotMetadata(empty);
  assert.deepEqual(again, empty);
  assert.notEqual(again.hostPermissions, empty.hostPermissions);
  assert.equal(again.baseUrl, 'local-library://raw//work?q=a#part');
  for (const hostPermissions of [null, [1], ['file:///*']])
    assert.throws(() => snapshotMetadata(runtimeMetadata({ hostPermissions })));
});

test('installed sidecars and canonical caches preserve only validated declarations without executing source', () => {
  const raw = { id: 'source', name: 'Source', version: 'historical', site: 'local-library://raw',
    hostPermissions: ['https://example.org:8443/books/*'], unknown: { secret: true } };
  const cache = normalizeCatalogMetadata({ metadata: raw });
  assert.deepEqual(cache.metadata.hostPermissions, raw.hostPermissions);
  assert.equal(cache.metadata.unknown, undefined);
  assert.deepEqual(normalizeCatalogMetadata({ metadata: cache }), cache);
  const noDeclaration = { ...raw }; delete noDeclaration.hostPermissions;
  assert.equal(Object.hasOwn(normalizeCatalogMetadata({ metadata: noDeclaration }).metadata, 'hostPermissions'), false);
  const empty = normalizeCatalogMetadata({ metadata: { ...raw, hostPermissions: [] } });
  assert.deepEqual(empty.metadata.hostPermissions, []);
  for (const hostPermissions of [null, ['https://example.org:65536/*']]) {
    assert.throws(() => normalizeCatalogMetadata({ metadata: { ...raw, hostPermissions } }));
    assert.throws(() => normalizeCatalogMetadata({ metadata: { ...cache, metadata: { ...cache.metadata, hostPermissions } } }));
  }
});

test('public load/get/metadata preserve declared-only permissions for authored V3 without legacy fabrication', async () => {
  const runtime = init();
  const source = await runtime.load('fixture', v3Source({ manifest: { hostPermissions: ['https://example.org:443/*'] } }));
  for (const metadata of [source.metadata, runtime.get('fixture').metadata, await runtime.call('plugin.metadata', { id: 'fixture' })]) {
    assert.deepEqual(metadata.hostPermissions, ['https://example.org:443/*']);
    assert.equal(Object.isFrozen(metadata.hostPermissions), true);
  }
  const without = await runtime.load('fixture', v3Source({ manifest: { hostPermissions: undefined } }));
  assert.equal(Object.hasOwn(without.metadata, 'hostPermissions'), false);
});
