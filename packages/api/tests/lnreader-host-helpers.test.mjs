import assert from 'node:assert/strict';
import * as NodeCrypto from 'node:crypto';
import test from 'node:test';
import { parse } from 'protobufjs';
import dayjs from '../src/legacy/dayjs.ts';
import init from '../src/index.ts';

import { createFetchHelpers } from '../src/legacy/create-fetch.ts';

test('LNReader Day.js import parses explicit dates and preserves the chapter instant for format("LLL")', async () => {
  const runtime = init({ modules: { dayjs } });
  await runtime.load(
    'dates',
    `const d=require('dayjs'); module.exports.default={
    id:'dates', name:'Dates', site:'https://example.invalid', version:'1',
    popularNovels(){return []}, parseChapter(){return ''}, parseNovel(path){
      const at=d('31.12.2025 14:05','DD.MM.YYYY HH:mm',true);
      return {name:'Test',path,chapters:[{name:'1',path:'/1',releaseTime:at.format('LLL')}]};
    }
  };`,
  );
  const details = await runtime.call('plugin.details', {
    id: 'dates',
    path: '/work',
  });
  assert.equal(
    details.chapters[0].releasedAt,
    new Date(2025, 11, 31, 14, 5).toISOString(),
  );
  const french = dayjs('2025-06-04').locale('fr');
  assert.equal(french.format('LL'), '4 juin 2025');
  assert.equal(dayjs.duration(3, 'days').asHours(), 72);
  assert.equal(dayjs.localeData().months().length, 12);
  assert.equal(typeof french.fromNow, 'function');
  assert.equal(typeof french.calendar, 'function');
});

const proto =
  'syntax="proto3"; message Sample { enum Stage { NONE=0; ACTIVE=1; } string name=1; bytes data=2; Stage stage=3; int64 count=4; string absent=5; }';
const type = parse(proto).root.lookupType('Sample');
const input = { name: 'x', data: Uint8Array.of(255), stage: 1, count: 17 };
const config = {
  proto,
  requestType: 'Sample',
  responseType: 'Sample',
  requestData: input,
};
const payload = type.encode(input).finish();
const frame = new Uint8Array(5 + payload.length);
new DataView(frame.buffer).setUint32(1, payload.length);
frame.set(payload, 5);

test('imported fetchProto takes its dialect at call time; wire bytes and returned values match each host', async () => {
  const calls = [];
  let lnReader = false;
  const { fetchProto } = createFetchHelpers(
    async (_url, request) => {
      calls.push(request);
      return new Response(frame);
    },
    { getUserAgent: () => 'test', Buffer, isLNReader: () => lnReader },
  );
  const init = {
    method: 'PUT',
    headers: { 'Content-Type': 'application/custom', 'X-Plugin': 'yes' },
  };
  lnReader = true;
  const ln = await fetchProto(config, 'https://example.invalid', init);
  const first = calls[0];
  assert.equal(first.method, 'PUT');
  assert.deepEqual(new Uint8Array(first.body), frame);
  assert.equal(
    new Headers(first.headers).get('Content-Type'),
    'application/custom',
  );
  assert.equal(new Headers(first.headers).get('X-Binary-Base64'), null);
  assert.equal(typeof ln.toJSON, 'function');
  assert.equal(ln.stage, 1);
  assert.ok(ln.data instanceof Uint8Array);
  assert.equal(ln.count.toString(), '17');
  assert.equal(Object.hasOwn(ln, 'absent'), false);

  lnReader = false;
  const nk = await fetchProto(config, 'https://example.invalid', init);
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].body, Buffer.from(frame).toString('base64'));
  assert.equal(calls[1].headers.get('X-Binary-Base64'), 'true');
  assert.equal(
    calls[1].headers.get('Content-Type'),
    'application/grpc-web+proto',
  );
  assert.equal(typeof nk.toJSON, 'undefined');
  assert.equal(nk.stage, 'ACTIVE');
  assert.equal(nk.data, '/w==');
  assert.equal(nk.count, '17');
  assert.equal(nk.absent, '');

  lnReader = true;
  await fetchProto(config, 'https://example.invalid');
  assert.equal(
    calls[2].headers.get('Content-Type'),
    'application/grpc-web+proto',
  );
  assert.equal(calls[2].headers.get('X-Binary-Base64'), null);
});
test('fetchText uses the native FileReader for an explicit GBK response, retaining normal UTF-8', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  let read = 0;
  Object.defineProperty(globalThis, 'FileReader', {
    configurable: true,
    value: class {
      async readAsText(blob, encoding) {
        read++;
        assert.equal(encoding, 'GBK');
        this.result = new TextDecoder(encoding).decode(
          await blob.arrayBuffer(),
        );
        this.onload();
      }
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'FileReader', descriptor);
    else delete globalThis.FileReader;
  });
  const gbk = Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4);
  const { fetchText } = createFetchHelpers(
    async url => new Response(url.endsWith('gbk') ? gbk : 'text'),
    { getUserAgent: () => 'test', Buffer },
  );
  assert.equal(
    await fetchText('https://example.invalid/gbk', undefined, 'GBK'),
    '\u4e2d\u6587',
  );
  assert.equal(await fetchText('https://example.invalid/utf8'), 'text');
  assert.equal(read, 1);
});

test('portable compatibility modules use the loaded source fetch and host crypto', async () => {
  let modules;
  const runtime = init({
    modules: scope => modules = scope.createCompatibilityModules({Buffer, NodeCrypto}),
    fetch: async (_, request) => {
      assert.deepEqual(request.body, frame);
      assert.equal(request.headers.get('X-Binary-Base64'), null);
      return new Response(frame);
    },
  });
  await runtime.load('compat', `module.exports.default = {
    id:'compat', name:'Compatibility', version:'1', site:'https://example.invalid',
    popularNovels(){return []}, parseChapter(){return ''}, parseNovel(){return {}}
  };`);
  const {fetchProto, fetchApi} = modules['@libs/fetch'];
  const result = await fetchProto(config, 'https://example.invalid');
  assert.equal(result.stage, 1);
  assert.equal(typeof result.toJSON, 'function');
  const {utf8ToBytes, bytesToUtf8} = modules['@libs/utils'];
  assert.equal(bytesToUtf8(utf8ToBytes('Việt')), 'Việt');
  assert.equal(modules['@libs/isAbsoluteUrl'].isUrlAbsolute('//example.invalid'), true);
  const {gcm} = modules['@nekori/aes'];
  const cipher = gcm(new Uint8Array(16), new Uint8Array(12));
  assert.deepEqual(cipher.decrypt(cipher.encrypt(frame)), frame);
  await runtime.remove('compat');
  await assert.rejects(fetchApi('https://example.invalid'));
});
