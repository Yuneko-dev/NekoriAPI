import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertHostPermission,
  compileHostPermissions,
  compileRequestPolicy,
  matchesHostPermissions,
  parseHostPermission,
  snapshotHostPermissions,
} from '../src/schema/host-permissions.ts';

const vectors = JSON.parse(readFileSync(new URL('./fixtures/host-permissions.json', import.meta.url), 'utf8'));

test('compiled request-policy transport is a detached frozen version-one JSON envelope', () => {
  const policy = compileRequestPolicy(['https://example.org/*'], 'https://example.org');
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(policy.rules), true);
  assert.equal(Object.isFrozen(policy.rules[0]), true);
  assert.deepEqual(JSON.parse(JSON.stringify(policy)), {
    version: 1, rules: [{ scheme: 'https', host: 'example.org', subdomains: false, port: null }],
  });
});

for (const { id, pattern, rule, allow, deny } of vectors.valid) {
  test(`shared permission vector: ${id}`, () => {
    assert.deepEqual(parseHostPermission(pattern), rule);
    const compiled = compileHostPermissions([pattern], 'legacy-non-url');
    assert.deepEqual(compiled, [rule]);
    assert.equal(Object.isFrozen(compiled), true);
    assert.equal(Object.isFrozen(compiled[0]), true);
    assert.deepEqual(JSON.parse(JSON.stringify(compiled)), [rule]);
    for (const url of allow) {
      assert.equal(matchesHostPermissions(compiled, url), true, url);
      assert.doesNotThrow(() => assertHostPermission(compiled, url));
    }
    for (const url of deny) {
      assert.equal(matchesHostPermissions(compiled, url), false, url);
      assert.throws(() => assertHostPermission(compiled, url), Error, url);
    }
  });
}

for (const { id, baseUrl, rules, allow, deny } of vectors.fallback) {
  test(`shared fallback vector: ${id}`, () => {
    const compiled = compileHostPermissions(undefined, baseUrl);
    assert.deepEqual(compiled, rules);
    assert.equal(Object.isFrozen(compiled), true);
    for (const url of allow) assert.equal(matchesHostPermissions(compiled, url), true, url);
    for (const url of deny) assert.equal(matchesHostPermissions(compiled, url), false, url);
  });
}

test('invalid match patterns and non-string values throw without echoing authored input', () => {
  for (const pattern of [...vectors.invalid, 'https://example.org/\u0000secret', 'https://exa\tmple.org/*',
    undefined, null, false, 1, {}, []]) {
    assert.throws(() => parseHostPermission(pattern), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes('secret'), false);
      assert.equal(error.cause, undefined);
      return true;
    }, String(pattern));
  }
});

test('empty and absent declarations have the same implicit grants; malformed declarations are rejected', () => {
  assert.equal(snapshotHostPermissions(undefined), undefined);
  assert.deepEqual(snapshotHostPermissions([]), []);
  assert.deepEqual(compileHostPermissions([], 'https://example.org'), compileHostPermissions(undefined, 'https://example.org'));
  for (const value of [null, 'https://example.org/*', {}, [null], [1], Array(1)]) {
    assert.throws(() => snapshotHostPermissions(value));
    assert.throws(() => compileHostPermissions(value, 'https://example.org'));
  }
  assert.throws(() => snapshotHostPermissions(['https://example.org/*', 'https://example.org/*']), /Duplicate/);
});

test('permission snapshots ignore overridden array helpers, detach indexed strings and freeze without freezing authors', () => {
  const input = ['https://example.org/books/*'];
  input.map = input[Symbol.iterator] = () => { throw new Error('authored iterator ran'); };
  let reads = 0;
  Object.defineProperty(input, 1, { configurable: true, get() { reads++; return 'https://other.example/*'; } });
  const copy = snapshotHostPermissions(input);
  assert.deepEqual(copy, ['https://example.org/books/*', 'https://other.example/*']);
  assert.equal(reads, 1);
  assert.notEqual(copy, input);
  assert.equal(Object.getPrototypeOf(copy), Array.prototype);
  assert.equal(Object.isFrozen(copy), true);
  assert.equal(Object.isFrozen(input), false);
  input[0] = '<all_urls>';
  assert.equal(copy[0], 'https://example.org/books/*');
  assert.throws(() => copy.push('<all_urls>'), TypeError);
});

test('compilation adds the current mirror without rewriting raw identities', () => {
  const rawBase = 'https://Example.org/base//?q=a#fragment';
  const declared = ['https://example.org/private/*'];
  const compiled = compileHostPermissions(declared, rawBase, 'https://mirror.example.org');
  assert.equal(matchesHostPermissions(compiled, 'https://mirror.example.org/'), true);
  assert.equal(rawBase, 'https://Example.org/base//?q=a#fragment');
  assert.deepEqual(declared, ['https://example.org/private/*']);
  assert.throws(() => { compiled[0].host = 'evil.example'; }, TypeError);
  assert.throws(() => { compiled.push(parseHostPermission('<all_urls>')); }, TypeError);
});

test('declared patterns add to the original and current resolved origins without accumulating old mirrors', () => {
  const base = 'https://Example.org/base//?q=a#fragment';
  const mirror = 'https://mirror.example.org:8443/books';
  const next = 'https://new.example.org';
  for (const declarations of [undefined, [], ['https://cdn.example.net/*']]) {
    const active = compileRequestPolicy(declarations, base, mirror).rules;
    assert.ok(matchesHostPermissions(active, 'https://example.org/chapter'));
    assert.ok(matchesHostPermissions(active, 'https://mirror.example.org:8443/'));
    assert.equal(matchesHostPermissions(active, 'https://cdn.example.net/'), !!declarations?.length);
    for (const denied of ['https://mirror.example.org/', 'http://example.org/', 'https://sub.example.org/', next]) {
      assert.equal(matchesHostPermissions(active, denied), false);
    }
    const reloaded = compileHostPermissions(declarations, base, next);
    assert.ok(matchesHostPermissions(reloaded, base));
    assert.ok(matchesHostPermissions(reloaded, next));
    assert.equal(matchesHostPermissions(reloaded, mirror), false);
  }
  assert.ok(matchesHostPermissions(compileHostPermissions(['https://mirror.example.org/*'], base, next), mirror));
  assert.equal(compileHostPermissions([], base, 'https://example.org').length, 1);
  assert.equal(compileHostPermissions(['https://*.example.org/*'], base, mirror).length, 1);
});

test('invalid original base never grants an origin, even when a resolver supplies a good URL', () => {
  const active = 'https://mirror.example.org';
  for (const invalid of ['', 'domain', 'file:///private', 'https://user:secret@example.org/', 'ftp://example.org']) {
    assert.deepEqual(compileHostPermissions([], invalid, active), compileHostPermissions(undefined, active));
    assert.deepEqual(compileHostPermissions([], invalid), []);
  }
});
