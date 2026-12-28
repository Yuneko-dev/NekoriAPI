import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { imageRequest, snapshotImageRequest } from '../src/runtime/image-request.ts';
import { snapshotMetadata, v3Metadata } from '../src/runtime/source-metadata.ts';
import { v3Source } from './plugin-fixtures.mjs';

const metadataKeys = [
  'apiVersion', 'isLNReader', 'id', 'name', 'version', 'lang', 'baseUrl',
  'defaultContentType', 'contentWarning', 'imageRequestInit',
];

function metadata(overrides = {}) {
  return {
    apiVersion: 3, isLNReader: false, id: 'fixture', name: 'Fixture', version: 'nightly / historical label',
    lang: 'arbitrary language label', baseUrl: 'local-library://raw//work?q=a#part',
    defaultContentType: 'mixed', contentWarning: 2, imageRequestInit: { headers: {} },
    ...overrides,
  };
}

function assertFrozenData(value, privateObjects = []) {
  const array = Array.isArray(value);
  assert.equal(Object.getPrototypeOf(value), array ? Array.prototype : Object.prototype);
  assert.equal(Object.isFrozen(value), true);
  assert.equal(privateObjects.includes(value), false);
  for (const key of Reflect.ownKeys(value)) {
    assert.equal(typeof key, 'string');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    assert.equal(descriptor.get, undefined);
    assert.equal(descriptor.set, undefined);
    assert.equal(descriptor.enumerable, !(array && key === 'length'));
    assert.equal(descriptor.writable, false);
    assert.equal(descriptor.configurable, false);
    if (descriptor.value !== null && typeof descriptor.value === 'object')
      assertFrozenData(descriptor.value, privateObjects);
    else if (key === 'isLNReader') assert.equal(typeof descriptor.value, 'boolean');
    else assert.ok(['string', 'number'].includes(typeof descriptor.value), key);
  }
}

function assertMetadata(value, { lang = true, assets = false, permissions = false, privateObjects = [] } = {}) {
  assert.deepEqual(Object.keys(value).sort(), [
    ...metadataKeys.filter(key => lang || key !== 'lang'), ...(assets ? ['assets'] : []),
    ...(permissions ? ['hostPermissions'] : []),
  ].sort());
  assert.equal(value.apiVersion, 3);
  assertFrozenData(value, privateObjects);
  assert.ok(Object.values(value.imageRequestInit.headers).every(header => typeof header === 'string'));
}

test('plain image headers normalize values to strings without retaining the source graph', () => {
  const secret = { secret: 'raw' };
  const headers = { x: secret, count: 7, enabled: false, empty: '', nil: null, missing: undefined };
  const request = { method: 'POST', body: 'raw body', headers, unknown: secret };
  const result = imageRequest(request, () => 'host agent');

  assert.deepEqual(result, {
    method: 'POST', body: 'raw body',
    headers: { x: '[object Object]', count: '7', enabled: 'false', empty: '', nil: 'null', missing: 'undefined', 'User-Agent': 'host agent' },
  });
  assert.notEqual(result, request);
  assert.notEqual(result.headers, headers);
  assert.ok(Object.values(result.headers).every(value => typeof value === 'string'));
  assert.equal(headers.x, secret);
  assert.equal(Object.isFrozen(headers), false);
  secret.secret = 'changed';
  headers.x = { secret: 'replacement' };
  assert.equal(result.headers.x, '[object Object]');
});

test('image request normalization preserves string methods, bodies and case-insensitive UA overrides', () => {
  let calls = 0;
  const userAgent = () => { calls++; return 'host agent'; };
  for (const name of ['user-agent', 'USER-AGENT', 'uSeR-aGeNt']) {
    assert.deepEqual(imageRequest({ method: '', body: '', headers: { [name]: '' } }, userAgent), {
      method: '', body: '', headers: { [name]: '' },
    });
  }
  assert.equal(calls, 0);
  assert.deepEqual(imageRequest(undefined, userAgent), { headers: { 'User-Agent': 'host agent' } });
  assert.deepEqual(imageRequest({ method: { raw: true }, body() {}, headers: null }), { headers: {} });
  assert.equal(calls, 1);
});

test('standard Headers remain usable and are detached instead of being frozen in place', () => {
  const headers = new Headers({ Referer: 'https://example.org/raw', 'User-Agent': 'source agent' });
  const request = { method: 'POST', body: 'raw payload', headers };
  const snapshot = snapshotMetadata(metadata({ imageRequestInit: request }));
  assert.deepEqual(snapshot.imageRequestInit, {
    method: 'POST', body: 'raw payload',
    headers: { referer: 'https://example.org/raw', 'user-agent': 'source agent' },
  });
  assertMetadata(snapshot, { privateObjects: [request, headers] });
  headers.set('Referer', 'https://example.org/changed');
  request.body = 'changed';
  assert.equal(snapshot.imageRequestInit.headers.referer, 'https://example.org/raw');
  assert.equal(snapshot.imageRequestInit.body, 'raw payload');
  assert.equal(Object.isFrozen(request), false);
  assert.equal(Object.isFrozen(headers), false);
});

test('Headers-like methods and private-field getters keep their original receiver', () => {
  class HeaderBag {
    #value = { secret: 'raw' };
    #calls = { forEach: 0, get: 0, iterations: 0 };
    get forEach() { this.#calls.forEach++; return this.each; }
    get get() { this.#calls.get++; return this.lookup; }
    each(callback) { this.#calls.iterations++; callback(this.#value, 'x'); callback('source agent', 'USER-AGENT'); }
    lookup() { return this.#value; }
    calls() { return this.#calls; }
  }
  const headers = new HeaderBag();
  const result = imageRequest({ headers }, () => { throw new Error('UA override was ignored'); });
  assert.deepEqual(result, { headers: { x: '[object Object]', 'USER-AGENT': 'source agent' } });
  assert.deepEqual(headers.calls(), { forEach: 1, get: 1, iterations: 1 });
  assert.ok(Object.values(result.headers).every(value => typeof value === 'string'));
});

test('image request and header accessors are materialized once as plain data', () => {
  const reads = { method: 0, body: 0, headers: 0, header: 0 };
  const headers = {
    get x() { assert.equal(this, headers); reads.header++; return 'original'; },
  };
  Object.defineProperty(headers, 'private', { get() { throw new Error('private header accessor escaped'); } });
  const request = {
    get method() { assert.equal(this, request); reads.method++; return reads.method === 1 ? 'POST' : { raw: true }; },
    get body() { assert.equal(this, request); reads.body++; return reads.body === 1 ? 'payload' : { raw: true }; },
    get headers() { assert.equal(this, request); reads.headers++; return headers; },
    get unknown() { throw new Error('unknown request accessor escaped'); },
  };
  const result = imageRequest(request);
  assert.deepEqual(result, { method: 'POST', body: 'payload', headers: { x: 'original' } });
  assert.deepEqual(reads, { method: 1, body: 1, headers: 1, header: 1 });
  for (const key of Object.keys(result)) assert.equal(Object.getOwnPropertyDescriptor(result, key).get, undefined);
});

test('special header names are own data properties rather than prototype mutations', () => {
  const headers = Object.create(null);
  headers.__proto__ = { secret: 'raw' };
  headers.constructor = 7;
  headers.toString = false;
  const snapshot = snapshotMetadata(metadata({ imageRequestInit: { headers } }));
  assert.deepEqual(snapshot.imageRequestInit.headers, {
    ['__proto__']: '[object Object]', constructor: '7', toString: 'false',
  });
  assertMetadata(snapshot, { privateObjects: [headers, headers.__proto__] });
  assert.equal(Object.getPrototypeOf(snapshot.imageRequestInit.headers), Object.prototype);
});

test('header coercion failures reject with a safe TypeError instead of a private thrown object', () => {
  const privateFailure = { secret: 'raw' };
  for (const value of [Object.create(null), { toString() { throw privateFailure; } }]) {
    assert.throws(() => imageRequest({ headers: { x: value } }), error => {
      assert.ok(error instanceof TypeError);
      assert.notEqual(error, privateFailure);
      assert.equal(error.cause, undefined);
      assert.equal(error.secret, undefined);
      assert.equal(error.message, 'Image header must be convertible to a string');
      return true;
    });
  }
});

test('runtime metadata is an exact deeply frozen snapshot, not a manifest or raw graph', () => {
  const secret = { secret: 'raw' };
  const headers = { x: secret };
  const request = { method: 'POST', body: 'payload', headers, receiver: secret };
  const assets = { icon: 'icon.png', customJS: 'custom.js', customCSS: 'custom.css', receiver: secret };
  const raw = metadata({ imageRequestInit: request, assets, origin: secret, sourceApiVersion: 1, minApiVersion: 1 });
  raw.receiver = raw;
  raw[Symbol('private')] = secret;
  Object.defineProperty(raw, 'unknown', { enumerable: true, get() { throw new Error('unknown metadata getter ran'); } });
  Object.defineProperty(assets, 'unknown', { enumerable: true, get() { throw new Error('unknown asset getter ran'); } });
  Object.defineProperty(request, 'unknown', { enumerable: true, get() { throw new Error('unknown request getter ran'); } });
  const snapshot = snapshotMetadata(raw);

  assertMetadata(snapshot, { assets: true, privateObjects: [raw, secret, request, headers, assets] });
  assert.deepEqual(Object.keys(snapshot.assets), ['icon', 'customJS', 'customCSS']);
  assert.deepEqual(snapshot.imageRequestInit, { method: 'POST', body: 'payload', headers: { x: '[object Object]' } });
  assert.equal(snapshot.version, 'nightly / historical label');
  assert.equal(snapshot.lang, 'arbitrary language label');
  assert.equal(snapshot.baseUrl, 'local-library://raw//work?q=a#part');

  assert.throws(() => { snapshot.name = 'changed'; }, TypeError);
  assert.throws(() => { snapshot.assets.icon = 'changed.png'; }, TypeError);
  assert.throws(() => { snapshot.imageRequestInit.body = 'changed'; }, TypeError);
  assert.throws(() => { snapshot.imageRequestInit.headers.x = secret; }, TypeError);
  raw.name = 'changed';
  assets.icon = 'changed.png';
  headers.x = 'changed';
  secret.secret = 'changed';
  assert.equal(snapshot.name, 'Fixture');
  assert.equal(snapshot.assets.icon, 'icon.png');
  assert.equal(snapshot.imageRequestInit.headers.x, '[object Object]');
  for (const value of [raw, request, headers, assets, secret]) assert.equal(Object.isFrozen(value), false);
});

test('runtime metadata never fabricates absent language, source assets or permissions', () => {
  const raw = metadata({ lang: undefined });
  const snapshot = snapshotMetadata(raw);
  assertMetadata(snapshot, { lang: false });
  assert.equal('lang' in snapshot, false);
  assert.equal('assets' in snapshot, false);
  assert.equal('hostPermissions' in snapshot, false);
  assert.equal(snapshot.version, raw.version);
  assert.equal(snapshot.baseUrl, raw.baseUrl);
});

test('metadata and asset private-field getters run once on the original objects and never escape', () => {
  const reads = Object.create(null);
  class Assets {
    #paths = { icon: 'icon.png', customJS: 'custom.js', customCSS: 'custom.css' };
    get icon() { reads.icon = (reads.icon ?? 0) + 1; return this.#paths.icon; }
    get customJS() { reads.customJS = (reads.customJS ?? 0) + 1; return this.#paths.customJS; }
    get customCSS() { reads.customCSS = (reads.customCSS ?? 0) + 1; return this.#paths.customCSS; }
    get private() { throw new Error('private asset getter ran'); }
  }
  const assets = new Assets();
  class Metadata {
    #data = metadata({ assets });
    value(key) { reads[key] = (reads[key] ?? 0) + 1; return this.#data[key]; }
    get apiVersion() { return this.value('apiVersion'); }
    get isLNReader() { return this.value('isLNReader'); }
    get id() { return this.value('id'); }
    get name() { return this.value('name'); }
    get version() { return this.value('version'); }
    get lang() { return this.value('lang'); }
    get baseUrl() { return this.value('baseUrl'); }
    get defaultContentType() { return this.value('defaultContentType'); }
    get contentWarning() { return this.value('contentWarning'); }
    get imageRequestInit() { return this.value('imageRequestInit'); }
    get assets() { return this.value('assets'); }
    get private() { throw new Error('private metadata getter ran'); }
  }
  const raw = new Metadata();
  const snapshot = snapshotMetadata(raw);
  assertMetadata(snapshot, { assets: true, privateObjects: [raw, assets] });
  assert.deepEqual({ ...reads }, Object.fromEntries([...metadataKeys, 'assets', 'icon', 'customJS', 'customCSS'].map(key => [key, 1])));
});

test('object-valued scalar metadata and source assets reject instead of exposing or freezing private objects', () => {
  const secret = { secret: 'raw' };
  for (const key of ['id', 'name', 'version', 'lang', 'baseUrl', 'defaultContentType', 'contentWarning'])
    assert.throws(() => snapshotMetadata(metadata({ [key]: secret })), /string|content type|content warning/);
  for (const assets of [null, [], { icon: secret }, { icon: 'icon.png', customJS: secret }, { icon: 'icon.png', customCSS: secret }])
    assert.throws(() => snapshotMetadata(metadata({ assets })), /assets|icon|customJS|customCSS/);
  assert.throws(() => snapshotMetadata(metadata({ apiVersion: 2 })), /apiVersion/);
  assert.equal(Object.isFrozen(secret), false);
});

test('re-snapshotting preserves canonical values while allocating independent frozen nested data', () => {
  const first = snapshotMetadata(metadata({ assets: { icon: 'icon.png' } }));
  const second = snapshotMetadata(first);
  assert.deepEqual(second, first);
  assertMetadata(second, { assets: true, privateObjects: [first, first.assets, first.imageRequestInit, first.imageRequestInit.headers] });
});

test('V3 metadata resolves authored language and UA defaults without leaking nested author properties', () => {
  const assets = { icon: 'icon.png', customJS: 'custom.js', sourceApiVersion: 1 };
  const headers = { Referer: 'https://example.org/raw' };
  let assetReads = 0;
  const plugin = {
    id: 'fixture', name: 'Fixture', version: '3.0.0', baseUrl: 'https://example.org',
    get assets() { assetReads++; return assets; },
    imageRequestInit: { headers, unknown: { secret: 'raw' } },
  };
  const snapshot = v3Metadata(plugin, { getUserAgent: () => 'host agent' }, { languageDirectory: 'Vietnamese' });
  assertMetadata(snapshot, { assets: true, privateObjects: [plugin, assets, headers, plugin.imageRequestInit] });
  assert.equal(assetReads, 1);
  assert.equal(snapshot.lang, 'Tiếng Việt');
  assert.equal(snapshot.defaultContentType, 'novel');
  assert.equal(snapshot.contentWarning, 0);
  assert.deepEqual(snapshot.assets, { icon: 'icon.png', customJS: 'custom.js' });
  assert.deepEqual(snapshot.imageRequestInit, { headers: { Referer: 'https://example.org/raw', 'User-Agent': 'host agent' } });
  assert.equal(v3Metadata({ ...plugin, lang: 'English' }, {}, { language: 'Français' }).lang, 'English');
  assert.equal(v3Metadata(plugin, {}, { language: 'English' }).lang, 'English');
  assert.throws(() => v3Metadata(plugin, {}, { language: 'en' }), /language label/);
});

function legacyMetadataSource(version) {
  return `
    const raw = {
      id:'legacy',name:'Historical Source',version:'nightly / historical label',lang:'arbitrary language label',
      site:'local-library://raw//work?q=a#part',
      ${version ? `isNekoriPlugin:true,minApiVersion:${version},` : ''}
      imageRequestInit:{method:'POST',body:'payload',headers:{x:{secret:'raw'},'uSeR-aGeNt':'source agent'}},
      origin:{secret:'private'},sourceApiVersion:1,
      isLNReader:${Boolean(version)}, // Deliberately opposite to the evaluator's classification.
      popularNovels(){return []},searchNovels(){return []},
      parseNovel(path){return {path,name:this.name,chapters:[]}},
      parseChapter(){return ${version ? `{state:'ready',type:'novel',html:'<p>Body</p>'}` : `'<p>Body</p>'`}},
    };
    require('@fixture/metadata').capture(raw);
    module.exports.default=raw;`;
}

for (const version of [undefined, 1, 2]) {
  test(`LNReader/v${version ?? 'none'} load/get/RPC metadata are canonical frozen snapshots, including refresh`, async () => {
    const { default: init } = await import('../src/index.ts');
    let raw;
    const runtime = init({
      getUserAgent: () => 'host agent',
      modules: { '@fixture/metadata': { capture(value) { raw = value; } } },
    });
    const code = legacyMetadataSource(version);
    const source = await runtime.load('legacy', code);
    assert.equal(runtime.get('legacy'), source);
    for (const snapshot of [source.metadata, await runtime.call('plugin.metadata', { id: 'legacy' })]) {
      assertMetadata(snapshot, { privateObjects: [raw, raw.imageRequestInit, raw.imageRequestInit.headers] });
      assert.equal(snapshot.isLNReader, version === undefined);
      assert.equal(snapshot.version, 'nightly / historical label');
      assert.equal(snapshot.lang, 'arbitrary language label');
      assert.equal(snapshot.baseUrl, raw.site);
      assert.deepEqual(snapshot.imageRequestInit, { method: 'POST', body: 'payload', headers: { x: '[object Object]', 'uSeR-aGeNt': 'source agent' } });
    }

    // These are private mutable request defaults. A refresh must normalize again,
    // including when legacy source code replaces the entire request object.
    raw.imageRequestInit.headers.x = 'private change';
    const secret = { secret: 'replacement' };
    raw.imageRequestInit = { method: 'PUT', body: 'refreshed', headers: { x: secret }, origin: raw };
    const refreshed = await runtime.call('plugin.metadata', { id: 'legacy' });
    assertMetadata(refreshed, { privateObjects: [raw, raw.imageRequestInit, raw.imageRequestInit.headers, secret] });
    assert.equal(refreshed.isLNReader, version === undefined);
    assert.deepEqual(refreshed.imageRequestInit, { method: 'PUT', body: 'refreshed', headers: { x: '[object Object]', 'User-Agent': 'host agent' } });
    assert.equal(source.metadata.imageRequestInit.method, 'POST');
    assert.equal(source.metadata.imageRequestInit.headers.x, '[object Object]');
    assert.equal(Object.isFrozen(raw.imageRequestInit.headers), false);

    const rpc = await runtime.call('plugin.load', { id: 'legacy', code });
    assert.equal(runtime.get('legacy').metadata, rpc);
    assertMetadata(rpc, { privateObjects: [raw, raw.imageRequestInit, raw.imageRequestInit.headers] });
    assert.deepEqual(rpc, source.metadata);
  });
}

test('authored V3 load/get/RPC metadata stay exact while the authored manifest validator stays strict', async () => {
  const { default: init } = await import('../src/index.ts');
  const runtime = init({ getUserAgent: () => 'host agent' });
  const code = v3Source({ manifest: {
    assets: { icon: 'icon.png', customJS: 'custom.js', customCSS: 'custom.css', raw: { secret: 'private' } },
    imageRequestInit: { method: 'POST', body: 'payload', headers: { Referer: 'https://example.org/raw' }, raw: { secret: 'private' } },
    origin: { secret: 'private' }, sourceApiVersion: 1, minApiVersion: 1, isLNReader: true,
  } });
  const source = await runtime.load('fixture', code);
  for (const snapshot of [source.metadata, runtime.get('fixture').metadata, await runtime.call('plugin.metadata', { id: 'fixture' }), await runtime.call('plugin.load', { id: 'fixture', code })]) {
    assertMetadata(snapshot, { assets: true, permissions: true });
    assert.equal(snapshot.isLNReader, false);
    assert.deepEqual(Object.keys(snapshot.assets), ['icon', 'customJS', 'customCSS']);
    assert.deepEqual(snapshot.imageRequestInit, { method: 'POST', body: 'payload', headers: { Referer: 'https://example.org/raw', 'User-Agent': 'host agent' } });
  }
  await assert.rejects(init().load('fixture', v3Source({ manifest: { imageRequestInit: { headers: { x: { secret: 'raw' } } } } })), /Image header.*string/);
  await assert.rejects(init().load('fixture', v3Source({ manifest: { baseUrl: 'local-library://source' } })), /URL/);
});

test('legacy metadata scalar validation also applies after load, while omitted language stays omitted', async () => {
  const { default: init } = await import('../src/index.ts');
  let raw;
  const runtime = init({ modules: { '@fixture/metadata': { capture(value) { raw = value; } } } });
  const code = legacyMetadataSource().replace("require('@fixture/metadata').capture(raw)", "delete raw.lang; require('@fixture/metadata').capture(raw)");
  const source = await runtime.load('legacy', code, 'legacy', true, { language: 'English' });
  assertMetadata(source.metadata, { lang: false });
  const secret = { secret: 'raw' };
  // The adapter snapshots the address at load. Neither a changed property nor a
  // subsequently throwing getter may be consulted to rebuild the host policy.
  const initialSite = source.metadata.baseUrl;
  Object.defineProperty(raw, 'site', { configurable: true, get() { throw new Error('site read twice'); } });
  assert.equal((await runtime.call('plugin.metadata', { id: 'legacy' })).baseUrl, initialSite);
  delete raw.site;
  assert.equal((await runtime.call('plugin.metadata', { id: 'legacy' })).baseUrl, initialSite);
  for (const key of ['id', 'name', 'version', 'lang']) {
    const original = raw[key];
    raw[key] = secret;
    await assert.rejects(runtime.call('plugin.metadata', { id: 'legacy' }), /string/);
    if (original === undefined) delete raw[key]; else raw[key] = original;
  }
  for (const key of ['id', 'name', 'version']) {
    const original = raw[key];
    delete raw[key];
    await assert.rejects(runtime.call('plugin.metadata', { id: 'legacy' }), /string/);
    raw[key] = original;
  }
  assertMetadata(await runtime.call('plugin.metadata', { id: 'legacy' }), { lang: false });
  assert.equal(Object.isFrozen(secret), false);

  for (const key of ['name', 'version', 'site']) {
    const missing = legacyMetadataSource().replace("require('@fixture/metadata').capture(raw)", `delete raw.${key}; require('@fixture/metadata').capture(raw)`);
    await assert.rejects(runtime.load('legacy', missing), /string/);
  }
});

test('canonical image bodies stay string-only without narrowing standard source fetch FormData support', async () => {
  const { default: init } = await import('../src/index.ts');
  const body = new FormData();
  body.append('image', 'value');
  // FormData is not a native image-metadata body. The existing image normalizer
  // accepts only strings; ordinary platform fetch keeps its own broader contract.
  const request = snapshotImageRequest({ body, headers: new Headers({ Accept: 'image/*' }) });
  assert.deepEqual(request, { headers: { accept: 'image/*' } });
  assertFrozenData(request, [body]);
  let received;
  const runtime = init({
    modules: { '@fixture/body': body },
    fetch: async (_url, options) => { received = options.body; return new Response('ok'); },
  });
  const source = await runtime.load('fixture', v3Source({ methods: `
    async chapter({ctx}) {
      await ctx.fetch(ctx.baseUrl, {method:'POST',body:require('@fixture/body')});
      return {state:'ready',html:'<p>Body</p>'};
    },
  ` }));
  await source.chapter({ path: 'chapter', work: 'work' });
  assert.equal(received, body);
  assert.equal(body.get('image'), 'value');
  await assert.rejects(init({ modules: { '@fixture/body': body } }).load('fixture', v3Source({ methods: `
    imageRequestInit: {headers:{},body:require('@fixture/body')},
  ` })), /body.*string/);
});

test('catalog normalization also returns its RuntimeMetadata as a deeply frozen snapshot', async () => {
  const { default: init } = await import('../src/index.ts');
  const raw = metadata({
    assets: { icon: 'icon.png', customJS: 'custom.js' },
    imageRequestInit: { method: 'POST', body: 'payload', headers: { Accept: 'image/*' } },
  });
  const input = { schemaVersion: 1, metadata: raw, host: {} };
  const result = await init().call('pluginCatalog.normalizeMetadata', { metadata: input });
  assertMetadata(result.metadata, { assets: true, privateObjects: [raw, raw.assets, raw.imageRequestInit, raw.imageRequestInit.headers] });
  assert.deepEqual(result.metadata, raw);
  assert.throws(() => { result.metadata.imageRequestInit.headers.Accept = 'changed'; }, TypeError);
  raw.assets.icon = 'changed.png';
  raw.imageRequestInit.headers.Accept = 'changed';
  assert.equal(result.metadata.assets.icon, 'icon.png');
  assert.equal(result.metadata.imageRequestInit.headers.Accept, 'image/*');
});

test('canonical host image-request types reject nested mutation and author-only request values', () => {
  const fixturePath = fileURLToPath(new URL('./metadata-boundary.type-fixture.ts', import.meta.url));
  const configPath = fileURLToPath(new URL('../tsconfig.json', import.meta.url));
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  assert.equal(config.error, undefined);
  const converted = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, resolve(configPath, '..'));
  assert.deepEqual(converted.errors, []);
  const options = { ...converted.options, noEmit: true };
  const fixture = `
    import type { CanonicalImageRequestInit, RuntimeMetadata, CachedRuntimeMetadata } from '../src/index';
    import type { ImageRequestInit } from '../src/sdk/context-types';
    import { snapshotImageRequest } from '../src/runtime/image-request';
    const canonical: CanonicalImageRequestInit = {method:'POST',body:'payload',headers:{Accept:'image/*'}};
    const headers: Readonly<Record<string,string>> = canonical.headers;
    const minimal: CanonicalImageRequestInit = {headers:{}};
    // @ts-expect-error canonical request fields are readonly
    canonical.method = 'PUT';
    // @ts-expect-error canonical request bodies are readonly
    canonical.body = 'changed';
    // @ts-expect-error canonical request headers are readonly
    canonical.headers.Accept = 'changed';
    // @ts-expect-error canonical request header collections cannot be replaced
    canonical.headers = {};
    // @ts-expect-error canonical request has no author-side string index signature
    canonical.site = 'legacy';
    // @ts-expect-error canonical request rejects unknown own properties
    const extra: CanonicalImageRequestInit = {headers:{},site:'legacy'};
    // @ts-expect-error canonical headers are plain serialized string records
    const rawHeaders: CanonicalImageRequestInit = {headers:new Headers()};
    // @ts-expect-error canonical headers contain only strings
    const objectHeader: CanonicalImageRequestInit = {headers:{x:{secret:'raw'}}};
    // @ts-expect-error native image-metadata bodies are strings, not FormData
    const formBody: CanonicalImageRequestInit = {headers:{},body:new FormData()};
    declare const metadata: RuntimeMetadata;
    const publicHeaders: Readonly<Record<string,string>> = metadata.imageRequestInit.headers;
    // @ts-expect-error the root metadata type uses the narrow readonly request
    metadata.imageRequestInit.body = 'changed';
    // @ts-expect-error root metadata header records are readonly
    metadata.imageRequestInit.headers.Accept = 'changed';
    // @ts-expect-error root metadata has no permissive author request index
    metadata.imageRequestInit.site = 'legacy';
    declare const cached: CachedRuntimeMetadata;
    const cachedRequest: CanonicalImageRequestInit = cached.imageRequestInit;
    // @ts-expect-error cached runtime metadata shares the readonly header contract
    cached.imageRequestInit.headers.Accept = 'changed';
    const normalized = snapshotImageRequest({headers:new Headers()});
    // @ts-expect-error the normalizer returns readonly canonical data too
    normalized.headers.Accept = 'changed';
    // The broad author request input remains independent from host metadata.
    const author: ImageRequestInit = {headers:new Headers(),method:'POST',body:'payload'};
    author.method = 'PUT';
    const standardFetch: RequestInit = {method:'POST',body:new FormData()};
    void [headers,minimal,extra,rawHeaders,objectHeader,formBody,publicHeaders,cachedRequest,author,standardFetch];
  `;
  const host = ts.createCompilerHost(options);
  const key = name => host.getCanonicalFileName(resolve(name));
  const isFixture = name => key(name) === key(fixturePath);
  const read = host.readFile.bind(host), exists = host.fileExists.bind(host), source = host.getSourceFile.bind(host);
  host.readFile = name => isFixture(name) ? fixture : read(name);
  host.fileExists = name => isFixture(name) || exists(name);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => isFixture(name)
    ? ts.createSourceFile(name, fixture, languageVersion, true)
    : source(name, languageVersion, onError, shouldCreate);
  const program = ts.createProgram([fixturePath], options, host);
  const file = program.getSourceFile(fixturePath);
  assert.ok(file);
  const diagnostics = [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
  assert.deepEqual(diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), []);
});


test('authored V3 sources load without assets or with reader assets only', async () => {
  const { default: init } = await import('../src/index.ts');
  for (const assets of [undefined, {}, { customCSS: 'reader.css' }, { customJS: 'static/reader.js' }]) {
    const runtime = init();
    const loaded = await runtime.load('fixture', v3Source({ manifest: { assets } }));
    assert.deepEqual(loaded.metadata.assets, assets);
  }
  for (const id of ['../escape', 'bad/id', 'con']) {
    const runtime = init();
    await assert.rejects(runtime.load('fixture', v3Source({ manifest: { id, assets: undefined } })), /safe|Unsafe/);
  }
  for (const field of ['icon', 'customJS', 'customCSS'])
    for (const value of ['', ' ', null, 42, '../escape', 'https://example.org/a']) {
      const runtime = init();
      await assert.rejects(runtime.load('fixture', v3Source({ manifest: { assets: { [field]: value } } })));
      assert.throws(() => snapshotMetadata(metadata({ assets: { [field]: value } })));
    }
});
