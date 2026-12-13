import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebViewAPI } from '../src/webview/api.ts';

function scope() {
  const controller = new AbortController();
  return {
    controller,
    value: {
      signal: controller.signal,
      assertActive() {
        if (controller.signal.aborted) throw new Error('retired');
      },
    },
  };
}
test('WebView cleanup does not depend on a cancelled callback settling', async () => {
  const owner = scope(),
    closed = [];
  const backend = {
    async open() {},
    async command() {
      return null;
    },
    async close(id) {
      closed.push(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const pending = api.run({ timeout: 5000 }, () => new Promise(() => {}));
  setTimeout(() => owner.controller.abort(), 10);
  await assert.rejects(pending, /cancelled/);
  assert.equal(closed.length, 1);
});
test('late native creation is closed after timeout and escaped page handles cannot be reused', async () => {
  const owner = scope(),
    closed = [];
  let finish;
  const backend = {
    open: () => new Promise(resolve => (finish = resolve)),
    async command() {
      return null;
    },
    async close(id) {
      closed.push(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  await assert.rejects(
    api.run({ timeout: 10 }, () => assert.fail('callback must not start')),
    /timed out/,
  );
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed.length, 2);
  let page;
  backend.open = async () => {};
  await api.run({ timeout: 1000 }, value => {
    page = value;
  });
  await assert.rejects(page.hide(), /has ended/);
});
test('user closing a native window rejects a detached callback and unregisters listeners', async () => {
  const owner = scope();
  let listener,
    removed = 0,
    closed = 0;
  const backend = {
    async open() {},
    async command() {
      return null;
    },
    async close() {
      closed++;
    },
    onClosed(_id, value) {
      listener = value;
      return () => removed++;
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const pending = api.run({ timeout: 1000 }, () => new Promise(() => {}));
  setTimeout(() => listener('WEBVIEW_USER_CANCELLED', 'closed by user'), 10);
  await assert.rejects(
    pending,
    error => error.code === 'WEBVIEW_USER_CANCELLED',
  );
  assert.equal(removed, 1);
  assert.equal(closed, 1);
});
test('unsupported backend and invalid timeouts fail explicitly', async () => {
  const owner = scope();
  await assert.rejects(
    createWebViewAPI(undefined, owner.value).run({}, () => 0),
    /does not provide/,
  );
  const backend = {
    async open() {
      assert.fail('must not open');
    },
    async command() {},
    async close() {},
  };
  for (const timeout of [-1, NaN, Infinity])
    await assert.rejects(
      createWebViewAPI(backend, owner.value).run({ timeout }, () => 0),
      /finite milliseconds/,
    );
});
