import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import init from '../src/index.ts';
import { createWebViewAPI } from '../src/webview/api.ts';
import { createWebViewQueue } from '../src/webview/lnreader-queue.ts';
import { createLNReaderWebViewFetch } from '../src/webview/lnreader.ts';
import { webViewHttpStatus } from '../src/webview/page.ts';
import { WebViewError } from '../src/webview/types.ts';
import { v3Source } from './plugin-fixtures.mjs';

function scope() {
  const controller = new AbortController();
  return {
    controller,
    value: {
      pluginId: 'test-source',
      getPluginName: () => 'Test source',
      signal: controller.signal,
      assertActive() {
        if (controller.signal.aborted) throw new Error('retired');
      },
    },
  };
}

function runPageScript(script, pageState) {
  return new Promise((resolve, reject) => {
    const window = {
      location: { href: pageState.url },
      __nekoriWebViewDocument: {
        send(payload) {
          resolve(JSON.stringify(payload));
        },
      },
    };
    const sandbox = {
      window,
      globalThis: undefined,
      location: window.location,
      document: {
        readyState: pageState.readyState ?? 'complete',
        querySelector(selectors) {
          return selectors
            .split(',')
            .some(s => pageState.matchedSelectors?.includes(s.trim()))
            ? {}
            : null;
        },
        title: pageState.title ?? '',
        documentElement: { outerHTML: pageState.html ?? '' },
        querySelectorAll(selector) {
          return pageState.matchedSelectors?.includes(selector)
            ? [{ textContent: 'matched content' }]
            : [];
        },
      },
      performance: {
        getEntriesByType(type) {
          return type === 'navigation'
            ? [{ responseStatus: pageState.responseStatus }]
            : [];
        },
      },
      setTimeout,
      clearTimeout,
    };
    sandbox.globalThis = sandbox;
    try {
      vm.runInNewContext(script, sandbox);
    } catch (error) {
      reject(error);
    }
  });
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

test('authored WebViews validate HTTP URLs without accepting private origin controls', async () => {
  const opened = [];
  const commands = [];
  const api = createWebViewAPI(
    {
      async open(_id, options) {
        opened.push(options);
      },
      async command(_id, command) {
        commands.push(command);
        return null;
      },
      async close() {},
    },
    scope().value,
  );
  const url = 'https://example.com:0/page';
  const baseURL = 'http://other.example.com:0/';
  await api.run(
    {
      allowedOrigin: 'https://unused.example',
      navigationOrigin: 'https://unused.example',
      pluginId: 'forged',
      pluginName: 'Forged name',
      interactive: false,
    },
    async page => {
      await assert.rejects(page.load('file:///bad'), TypeError);
      await assert.rejects(
        page.loadHtml('', { baseURL: 'https://user:pass@example.com' }),
        TypeError,
      );
      await page.load(url);
      await page.loadHtml('<p>ok</p>', { baseURL });
    },
  );
  assert.equal('allowedOrigin' in opened[0], false);
  assert.equal('navigationOrigin' in opened[0], false);
  assert.equal(opened[0].pluginId, 'test-source');
  assert.equal(opened[0].pluginName, 'Test source');
  assert.equal(opened[0].interactive, true);
  assert.deepEqual(
    commands.map(c => c.url ?? c.baseURL),
    [url, baseURL],
  );
});

test('runtime WebViews carry the loaded owner and canonical name across source generations', async () => {
  const opened = [];
  const runtime = init({
    webview: {
      async open(_id, options) { opened.push(options); },
      async command() { return null; },
      async close() {},
    },
  });
  const methods = `async chapter() {
    const {webview} = require('@nekori/webview');
    await webview.run({pluginId:'forged',pluginName:'Forged',interactive:false}, async () => {});
    return {state:'ready',html:'<p>Read</p>'};
  },`;
  for (const name of ['First name', 'Replacement name']) {
    await runtime.load('fixture', v3Source({ manifest: { name }, methods }), 'owner:key');
    await runtime.get('owner:key').chapter({path:'chapter',work:'work'});
  }
  await runtime.load('legacy-owner', `
    const {webview} = require('@nekori/webview');
    module.exports.default = {
      id:'legacy-metadata',name:'Legacy source',version:'1',site:'https://example.com',
      async parseChapter() {
        this.name = 'Mutated name';
        await webview.run({}, async () => {});
        return '<p>Legacy</p>';
      }
    };
  `, 'legacy:key', false);
  await runtime.get('legacy:key').chapter({path:'chapter',work:'work'});
  assert.deepEqual(opened.map(({pluginId,pluginName,interactive}) => ({pluginId,pluginName,interactive})), [
    {pluginId:'fixture',pluginName:'First name',interactive:true},
    {pluginId:'fixture',pluginName:'Replacement name',interactive:true},
    {pluginId:'legacy-owner',pluginName:'Legacy source',interactive:true},
  ]);
  await runtime.remove('owner:key');
  await runtime.remove('legacy:key');
});

test('verification waits for delayed presentation before polling and retrying', async () => {
  let present;
  const presentation = new Promise(resolve => { present = resolve; });
  const { read, opened } = browser([
    challenge,
    { onShow: () => presentation, title: 'Verified' },
    { title: 'Chapter' },
  ]);
  const pending = read();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened.length, 2);
  assert.equal(opened[1].evaluations, 0);
  present();
  assert.equal((await pending).title, 'Chapter');
  assert.equal(opened.length, 3);
});

test('page.load guards malformed JSON status responses and page.loadHtml clears stale status', async () => {
  const owner = scope();
  const responses = [
    'null',
    '{}',
    'not-json',
    JSON.stringify({ status: '200' }),
    JSON.stringify({ status: -1 }),
    JSON.stringify({ status: 404 }),
  ];
  let index = 0;
  const backend = {
    async open() {},
    async command(_id, command) {
      if (command.kind === 'load') return responses[index++] ?? null;
      return null;
    },
    async close() {},
  };
  const api = createWebViewAPI(backend, owner.value);

  await api.run({}, async page => {
    for (let i = 0; i < 5; i++) {
      await page.load('https://example.com/' + i);
      assert.equal(webViewHttpStatus(page), 0);
    }
    await page.load('https://example.com/missing');
    assert.equal(webViewHttpStatus(page), 404);
    await page.loadHtml('<html><body>local</body></html>', {
      baseURL: 'https://example.com/local',
    });
    assert.equal(webViewHttpStatus(page), undefined);
  });
});

const origin = 'https://example.com';
const chapter = origin + '/chapter';
const challenge = {
  title: 'Just a moment...',
  html: '<title>Just a moment...</title>',
};

// Execute the real page scripts against the documents seen by each browser session.
function browser(pages, getSite = () => 'https://Example.COM:443/home') {
  const opened = [];
  const sessions = new Map();
  const backend = {
    async open(id, options) {
      const page = pages[opened.length];
      assert.ok(page, 'unexpected WebView session');
      const session = { options, page, evaluations: 0, shown: false };
      opened.push(session);
      sessions.set(id, session);
    },
    async command(id, command) {
      const session = sessions.get(id);
      const { page } = session;
      if (command.kind === 'load') {
        session.load = command;
        return page.status == null
          ? null
          : JSON.stringify({ status: page.status });
      }
      if (command.kind === 'show') {
        session.shown = true;
        await page.onShow?.();
        if (page.showError) throw page.showError;
      }
      if (command.kind === 'evaluate') {
        assert.doesNotMatch(command.script, /setTimeout\(resolve/);
        const index = session.evaluations++;
        const state = page.documents ? page.documents[index] : page;
        assert.ok(state, 'unexpected page evaluation');
        if (state instanceof Error) throw state;
        return runPageScript(command.script, {
          url: session.load.url,
          ...state,
        });
      }
      return null;
    },
    async close(id) {
      sessions.delete(id);
    },
  };
  const api = createWebViewAPI(backend, scope().value);
  const fetch = createLNReaderWebViewFetch(api, getSite);
  return {
    opened,
    read: (url = chapter, options = {}) =>
      fetch(url, { settleMs: 0, ...options }),
  };
}

test('hidden reads restrict navigation and reject mismatched initial and final origins', async () => {
  const other = 'https://other.example/';
  const { read, opened } = browser([{ url: other }]);
  await assert.rejects(read(other), /cross-origin/);
  assert.equal(opened.length, 0);
  await assert.rejects(read(), /cross-origin/);
  assert.equal(opened[0].options.navigationOrigin, origin);
  assert.equal(opened[0].options.interactive, false);
  for (const site of [
    'not-a-url',
    'ftp://example.com',
    'https://user:pass@example.com',
  ]) {
    await assert.rejects(
      browser([], () => site).read(),
      /fetchViaWebview: invalid URL/,
    );
  }
});

test('verification can leave the origin but only a complete, same-origin page clear of challenges finishes it', async () => {
  const redirected = origin + '/verify';
  const documents = [
    { url: 'https://other.example/' },
    { readyState: 'interactive' },
    { title: ' Bot Verification ' },
    { matchedSelectors: ['#challenge-stage'] },
    { title: 'Chapter' },
  ];
  const { read, opened } = browser([
    { ...challenge, status: 403, url: redirected },
    { documents },
    { title: 'Chapter', html: '<p>Read me</p>' },
  ]);
  const result = await read(chapter, { userAgent: 'Reader', settleMs: 10 });
  assert.deepEqual(result, {
    ok: true,
    title: 'Chapter',
    html: '<p>Read me</p>',
    url: chapter,
  });
  assert.deepEqual(
    opened.map(s => s.options.navigationOrigin),
    [origin, undefined, origin],
  );
  assert.deepEqual(
    opened.map(s => s.options.interactive),
    [false, true, false],
  );
  assert.deepEqual(
    opened.map(s => s.shown),
    [false, true, false],
  );
  assert.deepEqual(
    opened.map(s => s.load.url),
    [chapter, redirected, chapter],
  );
  assert.ok(opened.every(s => s.options.userAgent === 'Reader'));
  assert.equal(opened[1].evaluations, documents.length);
  assert.equal(opened[0].load.waitUntil, 'load');
});

test('navigation responseStatus takes priority and invalid values fall back to load status', async () => {
  assert.equal(
    (await browser([{ status: 403, responseStatus: 200 }]).read()).ok,
    true,
  );
  await assert.rejects(
    browser([{ status: 200, responseStatus: 503 }]).read(),
    /HTTP 503/,
  );
  for (const responseStatus of [0, undefined, -1, 99, 200.5, 600]) {
    await assert.rejects(
      browser([{ status: 404, responseStatus }]).read(),
      /HTTP 404/,
    );
  }
  assert.equal((await browser([{ responseStatus: 0 }]).read()).ok, true);
});

test('selectors measure DOM content even on HTTP error pages', async () => {
  const { read } = browser([
    { status: 500, matchedSelectors: ['#content'] },
    { status: 403 },
  ]);
  const options = { waitForSelector: '#content', timeoutMs: 1500 };
  assert.equal((await read(chapter, options)).ok, true);
  assert.equal((await read(chapter, options)).ok, false);
});

test('only HTTP 403, 429 and 503 can signal a challenge among error responses without selectors', async () => {
  for (const status of [403, 429, 503]) {
    await assert.rejects(
      browser([{ status }]).read(),
      new RegExp('HTTP ' + status),
    );
    const { read, opened } = browser([
      { ...challenge, status },
      { showError: new WebViewError('WEBVIEW_USER_CANCELLED', 'closed') },
    ]);
    assert.deepEqual(await read(), { ok: true, url: chapter, ...challenge });
    assert.equal(opened[1].shown, true);
  }
  await assert.rejects(
    browser([{ ...challenge, status: 500 }]).read(),
    /HTTP 500/,
  );
});

test('verification failures preserve the original DOM result', async () => {
  for (const showError of [
    new WebViewError('WEBVIEW_TIMEOUT', 'timed out'),
    new WebViewError('WEBVIEW_ACTIVITY_DESTROYED', 'destroyed'),
    new Error('WEBVIEW_NO_ACTIVITY: no foreground activity'),
    Object.assign(new Error('WEBVIEW_NO_ACTIVITY: App must be in foreground'), {
      code: 'WEBVIEW_COMMAND',
    }),
  ]) {
    const { read, opened } = browser([
      { ...challenge, status: 200 },
      { showError },
    ]);
    assert.deepEqual(await read(), { ok: true, url: chapter, ...challenge });
    assert.equal(opened[1].shown, true);
  }
});

test('an expired queued read never opens and later reads still run', async () => {
  const { read, opened } = browser([{}, {}]);
  const first = read(chapter, { settleMs: 50 });
  await assert.rejects(read(origin + '/expired', { timeoutMs: 10 }), {
    code: 'WEBVIEW_TIMEOUT',
  });
  await first;
  await read(origin + '/next');
  assert.deepEqual(
    opened.map(s => s.load.url),
    [chapter, origin + '/next'],
  );
});

test('same-origin requests share an open prompt while hidden reads continue', async () => {
  let second;
  const { read, opened } = browser([
    challenge,
    {
      async onShow() {
        second = read(origin + '/second');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(opened.length, 3);
      },
      showError: new WebViewError('WEBVIEW_USER_CANCELLED', 'closed'),
    },
    challenge,
  ]);
  assert.equal((await read()).url, chapter);
  assert.equal((await second).url, origin + '/second');
  assert.equal(opened.filter(s => s.shown).length, 1);
});

test('retiring the verification owner leaves independent waiters active', async () => {
  const queue = createWebViewQueue();
  const owner = queue.verify(origin, async () => {
    throw new WebViewError('WEBVIEW_ABORTED', 'retired');
  });
  const waiting = queue.verify(origin, async () => true);
  await assert.rejects(owner, { code: 'WEBVIEW_ABORTED' });
  assert.equal(await waiting, true);
});

test('a declined check suppresses prompts for five minutes only on its origin', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const declined = {
    showError: new WebViewError('WEBVIEW_USER_CANCELLED', 'closed'),
  };
  let site = origin;
  const { read, opened } = browser(
    [challenge, declined, challenge, challenge, declined, challenge, declined],
    () => site,
  );
  await read();
  t.mock.timers.tick(299999);
  assert.equal((await read(origin + '/second')).ok, true);
  assert.equal(opened.length, 3);
  site = 'https://other.example';
  await read(site + '/chapter');
  assert.equal(opened.length, 5);
  site = origin;
  t.mock.timers.tick(1);
  await read();
  assert.equal(opened.length, 7);
});

test('a still-challenged retry returns its own DOM snapshot and starts cooldown', async () => {
  const retry = { ...challenge, html: challenge.html + '<p>retry</p>' };
  const { read, opened } = browser([
    challenge,
    { documents: [{ title: 'Verified' }] },
    retry,
    challenge,
  ]);
  assert.deepEqual(await read(), { ok: true, url: chapter, ...retry });
  assert.equal(opened.length, 3);
  assert.deepEqual(await read(), { ok: true, url: chapter, ...challenge });
  assert.equal(opened.length, 4);
});

test('hidden snapshots and visible polls retry navigation changes within the deadline', async () => {
  const changed = new Error('WEBVIEW_NAVIGATION_CHANGED: redirect');
  const navigated = new WebViewError('WEBVIEW_NAVIGATION_CHANGED', 'navigated');
  const { read, opened } = browser([
    { documents: [changed, navigated, challenge] },
    { documents: [changed, {}] },
    { title: 'Chapter' },
  ]);
  assert.equal((await read()).title, 'Chapter');
  assert.deepEqual(
    opened.map(s => s.evaluations),
    [3, 2, 1],
  );
  await assert.rejects(browser([changed]).read(chapter, { timeoutMs: 80 }), {
    code: 'WEBVIEW_TIMEOUT',
  });
});
