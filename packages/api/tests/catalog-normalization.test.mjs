import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { normalizeCatalog, normalizeCatalogMetadata } from '../src/catalog/normalize.ts';

// LNReader catalog spelling and source identity; no bundle execution is involved.
const legacy = {
  id: 'truyenfull', name: 'Truyện Full', version: '1.0.7', lang: 'Tiếng Việt',
  site: 'https://truyenfull.live', url: 'https://cdn.example/plugins/truyenfull.js',
  iconUrl: 'https://cdn.example/plugins/truyenfull.png',
  customJS: 'https://cdn.example/plugins/truyenfull.custom.js',
  customCSS: 'https://cdn.example/plugins/truyenfull.custom.css',
};
const v3 = {
  apiVersion: 3, id: 'catalog-v3', name: 'Canonical catalog', version: '3.2.1', lang: 'English',
  baseUrl: 'https://example.org/base//raw#part', url: 'https://cdn.example/v3.js',
  assets: { iconUrl: 'https://cdn.example/v3.png', customCSSUrl: 'https://cdn.example/v3.css' },
  hostPermissions: ['https://example.org/*'], defaultContentType: 'video', contentWarning: 2,
};
const forbidden = ['site', 'iconUrl', 'customJS', 'customCSS', 'isNekoriPlugin',
  'minApiVersion', 'origin', 'sourceApiVersion', 'hostPermissions', 'unknown'];
function noLegacy(value) {
  for (const key of forbidden) assert.equal(Object.hasOwn(value, key), false, key);
}

test('LNReader, Nekori v1/v2 and authored V3 lists produce exact canonical envelopes', () => {
  const result = normalizeCatalog({ entries: JSON.stringify([legacy,
    { ...legacy, id: 'nekori-one', isNekoriPlugin: true, minApiVersion: 1 },
    { ...legacy, id: 'nekori-two', minApiVersion: 2, contentType: 'mixed', contentWarning: 3 },
    { ...v3, unknown: { origin: 'secret' } },
  ]) });
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.items.length, 4);
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item).sort(), ['apiVersion', 'id', 'name', 'version', 'lang',
      'baseUrl', 'defaultContentType', 'contentWarning', 'url', 'assets'].sort());
    assert.equal(item.apiVersion, 3); noLegacy(item);
  }
  assert.equal(result.items[0].name, legacy.name);
  assert.equal(result.items[0].lang, legacy.lang);
  assert.equal(result.items[0].version, legacy.version);
  assert.deepEqual(result.items[0].assets, { iconUrl: legacy.iconUrl,
    customJSUrl: legacy.customJS, customCSSUrl: legacy.customCSS });
  assert.equal(result.items[2].defaultContentType, 'mixed');
  assert.equal(result.items[3].baseUrl, v3.baseUrl);
  assert.deepEqual(normalizeCatalog({ entries: result }), result);
});

test('historical labels/versions remain exact; listing minApiVersion has no host ceiling', () => {
  const item = normalizeCatalog({ entries: [{ ...legacy, lang: ' Việt / en ',
    version: 'not-semver 1.x', minApiVersion: 99 }] }).items[0];
  assert.equal(item.lang, ' Việt / en '); assert.equal(item.version, 'not-semver 1.x');
  for (const minApiVersion of [0, -1, 1.5, '2'])
    assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, minApiVersion }] }), /positive integer/);
});

test('authored V3 catalogs keep strict schema, permission, language and URL validation', () => {
  for (const patch of [{ lang: 'en' }, { hostPermissions: null }, { hostPermissions: ['file:///*'] },
    { hostPermissions: ['https://example.org/*', 'https://example.org/*'] },
    { defaultContentType: 'audio' }, { contentWarning: 'safe' }, { outputTarget: 'native' },
    { assets: { iconUrl: 'icon.png' }, iconUrl: legacy.iconUrl }, { apiVersion: 4 }])
    assert.throws(() => normalizeCatalog({ entries: [{ ...v3, ...patch }] }));
  for (const patch of [{ id: '../unsafe' }, { id: 'con' }, { url: 'file:///private' },
    { url: 'https://user:pass@example.org/plugin.js' }])
    assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, ...patch }] }));
});

test('catalog malformed roots and executable data reject without invoking getters', () => {
  for (const entries of ['not JSON', {}, { schemaVersion: 2, items: [] }])
    assert.throws(() => normalizeCatalog({ entries }));
  assert.throws(() => normalizeCatalog({ entries: [], allowEmpty: false }), /does not contain/);
  assert.deepEqual(normalizeCatalog({ entries: [], allowEmpty: true }), { schemaVersion: 1, items: [] });
  let invoked = false;
  const getter = { ...legacy, get name() { invoked = true; return 'Executed'; } };
  assert.throws(() => normalizeCatalog({ entries: [getter] }), /getters/); assert.equal(invoked, false);
  assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, execute() {} }] }), /plain JSON/);
  assert.throws(() => normalizeCatalog({ entries: Array(2) }), /every JSON item/);
  const cycle = { ...legacy }; cycle.self = cycle;
  assert.throws(() => normalizeCatalog({ entries: [cycle] }), /cycle/);
});

test('old apiVersion3 app sidecars split canonical metadata, listing URLs and host refs', () => {
  const old = { ...legacy, apiVersion: 3, origin: 'lnreader', sourceApiVersion: 1,
    isNekoriPlugin: false, minApiVersion: 1, contentType: 'image',
    customJSFile: '0123.custom.js', customCSSFile: '4567.custom.css', repositoryUrl: 'https://repo.example/plugins',
    imageRequestInit: { method: 'POST', headers: { Referer: legacy.site }, body: 'raw', unknown: 'discard' },
    unknown: 'discard',
  };
  const result = normalizeCatalogMetadata({ metadata: JSON.stringify(old) });
  assert.deepEqual(Object.keys(result).sort(), ['schemaVersion', 'metadata', 'catalog', 'host'].sort());
  assert.deepEqual(result.metadata, { apiVersion: 3, id: legacy.id, name: legacy.name,
    version: legacy.version, lang: legacy.lang, baseUrl: legacy.site, defaultContentType: 'image',
    contentWarning: 0, imageRequestInit: { method: 'POST', body: 'raw', headers: old.imageRequestInit.headers } });
  noLegacy(result.metadata);
  assert.deepEqual(result.catalog, { url: legacy.url, assets: { iconUrl: legacy.iconUrl,
    customJSUrl: legacy.customJS, customCSSUrl: legacy.customCSS } });
  assert.deepEqual(result.host, { customJSFile: old.customJSFile, customCSSFile: old.customCSSFile,
    repositoryUrl: old.repositoryUrl });
  assert.deepEqual(normalizeCatalogMetadata({ metadata: result }), result);
});

test('metadata-only caches need no listing/download fields or invented author declarations', () => {
  const result = normalizeCatalogMetadata({ metadata: { id: 'offline', name: 'Offline source',
    version: 'historical', site: 'https://example.org', contentWarning: 3 } });
  assert.equal(result.catalog, undefined); assert.deepEqual(result.host, {});
  assert.equal(result.metadata.lang, ''); assert.equal(result.metadata.assets, undefined);
  assert.equal(result.metadata.hostPermissions, undefined);
  assert.equal(result.metadata.defaultContentType, 'novel');
  assert.deepEqual(result.metadata.imageRequestInit, { headers: {} });
});

test('source output paths remain separate from catalog URLs and lexical traversal rejects', () => {
  const result = normalizeCatalogMetadata({ metadata: { ...v3,
    assets: { ...v3.assets, icon: 'icon.png', customJS: 'static/reader.js' } } });
  assert.deepEqual(result.metadata.assets, { icon: 'icon.png', customJS: 'static/reader.js' });
  assert.deepEqual(result.catalog.assets, v3.assets);
  assert.throws(() => normalizeCatalogMetadata({ metadata: { ...v3, assets: { icon: '../escape.png' } } }), /Unsafe/);
  assert.throws(() => normalizeCatalogMetadata({ metadata: { ...legacy, customJSFile: '../escape.js' } }), /Unsafe/);
});

test('only canonical caches preserve a known LNReader flag; missing stays unknown', () => {
  const cache = normalizeCatalogMetadata({ metadata: { ...legacy, isLNReader: true } });
  assert.equal(Object.hasOwn(cache.metadata, 'isLNReader'), false);
  assert.deepEqual(normalizeCatalogMetadata({ metadata: cache }), cache);
  for (const isLNReader of [true, false]) {
    const known = { ...cache, metadata: { ...cache.metadata, isLNReader } };
    assert.deepEqual(normalizeCatalogMetadata({ metadata: known }), known);
  }
  for (const isLNReader of ['true', null])
    assert.throws(() => normalizeCatalogMetadata({ metadata: { ...cache, metadata: { ...cache.metadata, isLNReader } } }), /isLNReader/);
});

test('unknown/corrupt cache envelopes reject; canonical cache parsing executes no plugin', () => {
  for (const metadata of [{ schemaVersion: 2 }, { schemaVersion: 1, metadata: {} },
    { schemaVersion: 1, metadata: { ...v3, apiVersion: 2 } }])
    assert.throws(() => normalizeCatalogMetadata({ metadata }));
  const cache = normalizeCatalogMetadata({ metadata: legacy });
  assert.deepEqual(normalizeCatalogMetadata({ metadata: cache }), cache);
  const runtime = init({ warn() { throw new Error('No plugin may execute'); } });
  assert.throws(() => runtime.get('truyenfull'), /not loaded/);
});

test('registered normalization RPCs need no plugin id and return exact package data', async () => {
  const runtime = init();
  assert.ok(runtime.methods.includes('pluginCatalog.normalize'));
  assert.ok(runtime.methods.includes('pluginCatalog.normalizeMetadata'));
  assert.deepEqual(await runtime.call('pluginCatalog.normalize', { entries: [legacy, v3] }),
    normalizeCatalog({ entries: [legacy, v3] }));
  assert.deepEqual(await runtime.call('pluginCatalog.normalizeMetadata', { metadata: legacy }),
    normalizeCatalogMetadata({ metadata: legacy }));
});


test('canonical cache outputs whitelist nested metadata, assets, locations and host fields', () => {
  const old = normalizeCatalogMetadata({ metadata: legacy });
  const result = normalizeCatalogMetadata({ metadata: {
    ...old, unknown: { sourceApiVersion: 2 },
    metadata: { ...old.metadata, unknown: true, origin: 'v3',
      assets: { icon: 'icon.png', unknown: true },
      imageRequestInit: { headers: { Accept: 'image/*' }, unknown: true } },
    catalog: { ...old.catalog, unknown: true, assets: { ...old.catalog.assets, unknown: true } },
    host: { ...old.host, unknown: true, permissions: ['https://*/*'] },
  } });
  noLegacy(result.metadata);
  assert.deepEqual(result.metadata.assets, { icon: 'icon.png' });
  assert.deepEqual(result.metadata.imageRequestInit, { headers: { Accept: 'image/*' } });
  assert.deepEqual(result.catalog, old.catalog);
  assert.deepEqual(result.host, old.host);
  assert.equal(result.unknown, undefined);
  const incomplete = { ...old.metadata }; delete incomplete.imageRequestInit;
  assert.throws(() => normalizeCatalogMetadata({ metadata: { ...old, metadata: incomplete } }), /incomplete/);
  assert.throws(() => normalizeCatalogMetadata({ metadata: { ...legacy, apiVersion: 4 } }), /apiVersion/);
});

test('dynamic historical sites do not discard a catalog or become an implicit origin', async () => {
  const runtime = init();
  const entries = [
    legacy,
    { ...legacy, id: 'ln.hako.vn', site: 'domain', minApiVersion: 1 },
    { ...legacy, id: 'yuneko.m3uplayer', site: 'referer', minApiVersion: 2 },
    { ...legacy, id: 'unavailable', site: 'file:///invalid' },
    { ...legacy, id: 'missing', site: null },
    v3,
  ];
  const result = await runtime.call('pluginCatalog.normalize', { entries });
  assert.deepEqual(result.items.map(item => item.baseUrl), [legacy.site, '', '', '', '', v3.baseUrl]);
  assert.deepEqual(normalizeCatalog({ entries: result }), result);
  for (const item of result.items) noLegacy(item);
  for (const baseUrl of ['', 'domain', 'file:///invalid'])
    assert.throws(() => normalizeCatalog({ entries: [{ ...v3, baseUrl }] }));
  assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, site: 'domain', url: 'relative' }] }));
  assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, site: 'domain', iconUrl: 'not-a-url' }] }));
  assert.throws(() => normalizeCatalog({ entries: [{ ...legacy, site: {} }] }));
});


test('optional catalog assets normalize to an object and retain CSS/JS without an icon', () => {
  for (const entry of [{ ...v3, assets: undefined }, { ...legacy, iconUrl: undefined, customJS: undefined, customCSS: undefined }]) {
    const item = normalizeCatalog({ entries: [JSON.parse(JSON.stringify(entry))] }).items[0];
    assert.deepEqual(item.assets, {});
    assert.deepEqual(normalizeCatalog({ entries: { schemaVersion: 1, items: [item] } }).items[0], item);
  }
  for (const assets of [{}, { customCSSUrl: 'https://cdn.example/reader.css' }, { customJSUrl: 'https://cdn.example/reader.js' }])
    assert.deepEqual(normalizeCatalog({ entries: [{ ...v3, assets }] }).items[0].assets, assets);
  for (const field of ['iconUrl', 'customJSUrl', 'customCSSUrl'])
    for (const value of ['', ' ', null, 42, '../invalid', 'file:///asset', 'https://user:pass@example.org/a'])
      assert.throws(() => normalizeCatalog({ entries: [{ ...v3, assets: { [field]: value } }] }));
  for (const assets of [null, [], ''])
    assert.throws(() => normalizeCatalog({ entries: [{ ...v3, assets }] }));
});

test('cached source assets accept empty/CSS/JS-only objects and validate provided paths', () => {
  const cache = normalizeCatalogMetadata({ metadata: legacy });
  for (const assets of [{}, { customCSS: 'reader.css' }, { customJS: 'static/reader.js' }]) {
    const result = normalizeCatalogMetadata({ metadata: { ...cache, metadata: { ...cache.metadata, assets } } });
    assert.deepEqual(result.metadata.assets, assets);
    assert.deepEqual(normalizeCatalogMetadata({ metadata: result }), result);
  }
  for (const field of ['icon', 'customJS', 'customCSS'])
    for (const value of ['', ' ', null, 42, '../escape', 'https://example.org/a'])
      assert.throws(() => normalizeCatalogMetadata({ metadata: { ...cache, metadata: { ...cache.metadata, assets: { [field]: value } } } }));
  for (const field of ['iconUrl', 'customJSUrl', 'customCSSUrl'])
    for (const value of ['', null, 'bad'])
      assert.throws(() => normalizeCatalogMetadata({ metadata: { ...cache, catalog: { assets: { [field]: value } } } }));
});
