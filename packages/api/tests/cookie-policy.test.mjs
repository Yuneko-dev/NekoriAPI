import assert from 'node:assert/strict';
import test from 'node:test';
import { createCookiePolicyFacade } from '../src/runtime/cookie-policy.ts';
import { compileRequestPolicy } from '../src/schema/host-permissions.ts';

const url = 'https://sub.example.org/books/chapter';
function fixture(patterns = ['https://sub.example.org/*']) {
  const events = [];
  let active = true;
  const state = {
    read: [{ name: 'sid', value: 'secret' }],
    prepared: { url, header: 'sid=secret; Path=/books', domain: 'sub.example.org', hostOnly: true, path: '/books' },
  };
  const capabilities = {
    enforceHostPermissions: true,
    assertActive() { assert.equal(this, capabilities); if (!active) throw new Error('scope closed'); },
    getRequestPolicy() { assert.equal(this, capabilities); return compileRequestPolicy(patterns, url); },
  };
  const bindings = {
    async readArray(target, useWebKit) { assert.equal(this, bindings); events.push(['read', target, useWebKit]); return state.read; },
    async prepareSet(target, input, useWebKit) {
      assert.equal(this, bindings);
      events.push(['prepareSet', target, input, useWebKit]);
      return state.prepared;
    },
    async prepareSetFromResponse(target, header) {
      assert.equal(this, bindings);
      events.push(['prepareHeader', target, header]);
      return state.prepared;
    },
    async commit(prepared) { assert.equal(this, bindings); events.push(['commit', prepared]); return true; },
    async flush() { assert.equal(this, bindings); events.push(['flush']); },
  };
  const facade = createCookiePolicyFacade(bindings, capabilities);
  return { facade, bindings, capabilities, events, state, close() { active = false; } };
}

test('URL-authorized header-only reads remain feasible without fabricated domains or private-jar claims', async () => {
  const { facade, state, events } = fixture();
  const result = await facade.get(url, true);
  assert.deepEqual(result, { sid: { name: 'sid', value: 'secret' } });
  assert.deepEqual(state.read, [{ name: 'sid', value: 'secret' }]);
  assert.deepEqual(events, [['read', url, true]]);
  assert.equal(Object.hasOwn(result.sid, 'domain'), false);
  assert.equal(Object.hasOwn(result.sid, 'hostOnly'), false);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.sid), true);
  assert.equal(Object.isFrozen(facade), true);
  for (const method of Object.values(facade)) assert.equal(Object.isFrozen(method), true);
});

test('denied URL fails before any native read, preparation or mutation', async () => {
  const { facade, events } = fixture();
  for (const target of ['https://other.example.org/', 'http://sub.example.org/', 'https://user:secret@sub.example.org/']) {
    await assert.rejects(facade.get(target), Error);
    await assert.rejects(facade.set(target, { name: 'sid', value: 'secret' }), Error);
    await assert.rejects(facade.setFromResponse(target, 'sid=secret'), Error);
  }
  assert.deepEqual(events, []);
});

test('native-prepared exact packet writes preserve native receivers and optional useWebKit arguments', async () => {
  const { facade, events, state } = fixture();
  const cookie = { name: 'sid', value: 'secret', path: '/books' };
  assert.equal(await facade.set(url, cookie, false), true);
  assert.deepEqual(events, [['prepareSet', url, cookie, false], ['commit', state.prepared]]);
  assert.notEqual(events[0][2], cookie);
  assert.notEqual(events[1][1], state.prepared);
  assert.equal(Object.isFrozen(events[1][1]), true);
  assert.equal(await facade.flush(), undefined);
  assert.deepEqual(events.at(-1), ['flush']);
});

test('parent/sibling cookie scopes are denied before commit, even if another sibling is independently granted', async () => {
  const { facade, events, state } = fixture(['https://sub.example.org/*', 'https://other.example.org/*']);
  for (const domain of ['.example.org', 'other.example.org', 'sub.example.org.evil', 'sub.example.org:443']) {
    state.prepared = { ...state.prepared, domain, hostOnly: false };
    await assert.rejects(facade.set(url, { name: 'sid', value: 'secret', domain }), Error);
  }
  assert.equal(events.some(([kind]) => kind === 'commit'), false);
});

test('explicit wildcard grants parent domain and forwards one Set-Cookie value with Expires comma intact', async () => {
  const { facade, state, events } = fixture(['https://*.example.org/*']);
  state.prepared = { ...state.prepared, domain: 'example.org', hostOnly: false };
  const header = 'sid=secret; Domain=.example.org; Expires=Wed, 09 Jun 2027 10:18:14 GMT; Secure';
  assert.equal(await facade.setFromResponse(url, header), true);
  assert.deepEqual(events, [['prepareHeader', url, header], ['commit', state.prepared]]);
});

test('prepared scope, URL and typed packet are checked before any response mutation', async () => {
  const { facade, state, events } = fixture();
  const prepared = state.prepared;
  for (const patch of [{ domain: '.example.org', hostOnly: false }, { domain: undefined }, { domain: '' },
    { url: 'https://other.example.org/' }, { hostOnly: undefined }, { path: null }, { header: {} }]) {
    state.prepared = { ...prepared, ...patch };
    await assert.rejects(facade.set(url, { name: 'sid', value: 'secret' }), Error);
  }
  assert.equal(events.some(([kind]) => kind === 'commit'), false);
});

test('prepared scope is captured once and revocation during snapshot blocks commit', async () => {
  const { facade, state, close, events } = fixture();
  Object.defineProperty(state.prepared, 'domain', { get() { close(); return 'sub.example.org'; } });
  await assert.rejects(facade.set(url, { name: 'sid', value: 'secret' }), /scope closed/);
  assert.equal(events.some(([kind]) => kind === 'commit'), false);
});

test('accurate returned domains are authorized before exposing cookie values; absent domains stay URL-only', async () => {
  const { facade, state } = fixture();
  let exposed = 0;
  state.read = [{ name: 'sid', domain: '.example.org', get value() { exposed++; return 'parent-secret'; } },
    { name: 'sid', value: 'host-secret', domain: 'sub.example.org' }];
  await assert.rejects(facade.get(url), Error);
  assert.equal(exposed, 0);
  state.read = [{ name: 'sid', value: 'secret', domain: 'sub.example.org' }];
  assert.deepEqual(await facade.get(url), { sid: state.read[0] });
  state.read = [{ name: 'empty', value: '' }];
  assert.deepEqual(await facade.get(url), { empty: { name: 'empty', value: '' } });
});

test('native public-suffix/domain validity is required even when permissions themselves are broad', async () => {
  const { facade, bindings, events } = fixture(['<all_urls>']);
  bindings.prepareSet = async () => { throw new Error('native rejected public suffix: secret'); };
  await assert.rejects(facade.set(url, { domain: '.org', name: 'sid', value: 'secret' }), error => {
    assert.equal(error.message.includes('secret'), false);
    assert.equal(error.cause, undefined);
    return true;
  });
  assert.equal(events.some(([kind]) => kind === 'commit'), false);
});

test('global session-cookie wipe is denied under restricted and all-host policies', async () => {
  for (const patterns of [['https://sub.example.org/*'], ['<all_urls>']]) {
    const { facade, events } = fixture(patterns);
    await assert.rejects(facade.removeSessionCookies(), /session-cookie/);
    assert.deepEqual(events, []);
  }
});

test('generation revocation during preparation prevents mutation and late reads never expose results', async () => {
  for (const operation of ['set', 'get']) {
    const { facade, bindings, close, events } = fixture();
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    const prepared = { url, header: 'sid=secret', domain: 'sub.example.org', hostOnly: true, path: '/' };
    if (operation === 'set') bindings.prepareSet = async () => { await waiting; return prepared; };
    else bindings.readArray = async () => { await waiting; return [{ name: 'sid', value: 'late-secret' }]; };
    const pending = operation === 'set' ? facade.set(url, { name: 'sid', value: 'secret' }) : facade.get(url);
    const rejected = assert.rejects(pending, /scope closed/);
    close();
    release();
    await rejected;
    assert.equal(events.some(([kind]) => kind === 'commit'), false);
  }
});

test('already-issued native commit can finish after revocation, without a rollback or success claim', async () => {
  const { facade, bindings, close, events } = fixture();
  bindings.commit = async () => {
    events.push(['native-effect']); close(); return true;
  };
  await assert.rejects(facade.set(url, { name: 'sid', value: 'secret' }), /scope closed/);
  assert.equal(events[0][0], 'prepareSet');
  assert.deepEqual(events.at(-1), ['native-effect']);
  assert.equal(events.length, 2);
});

test('native failure diagnostics and malformed arguments never echo cookie/header/token values', async () => {
  const { facade, bindings } = fixture();
  bindings.readArray = async () => { throw { message: 'secret', header: 'sid=secret' }; };
  bindings.prepareSetFromResponse = async () => { throw new Error('sid=secret; Expires=secret'); };
  bindings.flush = async () => { throw new Error('secret'); };
  for (const action of [() => facade.get(url), () => facade.setFromResponse(url, 'sid=secret'), () => facade.flush(),
    () => facade.setFromResponse(url, { secret: true })]) {
    await assert.rejects(action(), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes('secret'), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('cookie domain comparison shares IDNA, trailing-dot and exact IP permission rules', async () => {
  const { facade, state } = fixture(['https://*.bücher.example/*', 'http://[::1]:8080/*']);
  state.prepared = { ...state.prepared, url: 'https://sub.xn--bcher-kva.example/', domain: 'xn--bcher-kva.example', hostOnly: false };
  assert.equal(await facade.set('https://sub.xn--bcher-kva.example/', { name: 'sid', value: 'secret' }), true);
  state.prepared = { ...state.prepared, url: 'http://[::1]:8080/', domain: '[::1]', hostOnly: true };
  assert.equal(await facade.set('http://[::1]:8080/', { name: 'sid', value: 'secret' }), true);
  state.prepared = { ...state.prepared, domain: '[::2]' };
  await assert.rejects(facade.set('http://[::1]:8080/', { name: 'sid', value: 'secret' }), Error);
});

test('all array entries are authorized before duplicate-name collapse and prototype-sensitive names are safe', async () => {
  const { facade, state } = fixture();
  state.read = [{ name: '__proto__', value: 'first' }, { name: 'sid', value: 'old' }, { name: 'sid', value: 'new' }];
  state.read[Symbol.iterator] = () => { throw new Error('native array helper ran'); };
  const result = await facade.get(url);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(Object.hasOwn(result, '__proto__'), true);
  assert.deepEqual(result.__proto__, { name: '__proto__', value: 'first' });
  assert.equal(result.sid.value, 'new');
});

test('object arguments and prepared packets project known scalar fields once without retained author graphs', async () => {
  const { facade, events, state } = fixture();
  let reads = 0;
  const cookie = { name: 'sid', get value() { reads++; return 'secret'; }, maxAge: 0, unknown: { secret: true } };
  Object.defineProperty(cookie, 'private', { get() { throw new Error('unknown input getter ran'); } });
  state.prepared.unknown = { secret: true };
  await facade.set(url, cookie);
  assert.equal(reads, 1);
  assert.deepEqual(events[0][2], { name: 'sid', value: 'secret', maxAge: 0 });
  assert.equal(events[1][1].unknown, undefined);
  assert.equal(Object.isFrozen(events[0][2]), true);
});

test('cookie calls fail before declaration initialization and pin policy at invocation admission', async () => {
  const { facade, capabilities, events } = fixture();
  capabilities.getRequestPolicy = () => { throw new Error('Plugin capabilities are not initialized'); };
  await assert.rejects(facade.get(url), /not initialized/);
  await assert.rejects(facade.flush(), /not initialized/);
  assert.deepEqual(events, []);
});

test('one invocation cannot borrow changed capabilities policy after native preparation awaits', async () => {
  const { facade, capabilities, bindings, state, events } = fixture();
  state.prepared = { ...state.prepared, domain: 'example.org', hostOnly: false };
  bindings.prepareSet = async () => {
    capabilities.getRequestPolicy = () => compileRequestPolicy(['https://*.example.org/*'], url);
    return state.prepared;
  };
  await assert.rejects(facade.set(url, { name: 'sid', value: 'secret' }), /permission/);
  assert.deepEqual(events, []);
  assert.equal(await facade.set(url, { name: 'sid', value: 'secret' }), true);
  assert.equal(events[0][0], 'commit');
});

test('invalid object scalars and throwing accessors produce safe errors before native preparation', async () => {
  const { facade, events } = fixture();
  for (const patch of [{ maxAge: Infinity }, { maxAge: 1.5 }, { sameSite: 'unsupported' }, { domain: {} },
    { secure: 'true' }, { expires: null }]) {
    await assert.rejects(facade.set(url, { name: 'sid', value: 'secret', ...patch }), /Invalid cookie/);
  }
  await assert.rejects(facade.set(url, { name: 'sid', value: 'secret', get domain() {
    throw new Error('secret raw authored data');
  } }), error => error.message === 'Invalid cookie data' && error.cause === undefined);
  await assert.rejects(facade.get(url, { secret: true }), /Invalid cookie store option/);
  assert.deepEqual(events, []);
});

test('native canonical URL spelling is authorized without changing scope or committing original input bytes', async () => {
  const { facade, bindings, state, events } = fixture();
  const original = 'https://SUB.EXAMPLE.ORG:443/books/chapter';
  state.prepared = { ...state.prepared, header: 'sid=native-serialized; Path=/books' };
  assert.equal(await facade.setFromResponse(original, 'sid=original-bytes'), true);
  assert.deepEqual(events, [['prepareHeader', original, 'sid=original-bytes'], ['commit', state.prepared]]);
  bindings.commit = async () => false;
  assert.equal(await facade.set(url, { name: 'sid', value: 'secret' }), false);
});


test('default and disabled enforcement allow undeclared cookie URLs and parent domains without reading grants', async () => {
  for (const enforceHostPermissions of [undefined, false]) {
    const { bindings, capabilities, state, events, close } = fixture([]);
    const target = 'https://other.example.net/books';
    state.read = [{ name: 'sid', value: 'parent', domain: '.example.net' }];
    state.prepared = { url: target, header: 'sid=parent; Domain=example.net', domain: 'example.net', hostOnly: false, path: '/' };
    capabilities.getRequestPolicy = () => { throw new Error('must not consult grants'); };
    const facade = createCookiePolicyFacade(bindings, { ...capabilities,
      enforceHostPermissions, assertActive: () => capabilities.assertActive() });
    assert.equal((await facade.get(target)).sid.value, 'parent');
    assert.equal(await facade.set(target, { name: 'sid', value: 'parent', domain: '.example.net' }), true);
    assert.equal(await facade.setFromResponse(target, 'sid=parent; Domain=example.net'), true);
    await facade.flush();
    assert.equal(events.filter(([kind]) => kind === 'commit').length, 2);
    close();
    await assert.rejects(facade.get(target), /scope closed/);
  }
});
