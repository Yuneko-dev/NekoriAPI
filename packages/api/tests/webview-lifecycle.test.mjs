import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createWebViewAPI } from '../src/webview/api.ts';
import { createLNReaderWebViewFetch } from '../src/webview/lnreader.ts';
import { webViewHttpStatus } from '../src/webview/page.ts';
import { WebViewError } from '../src/webview/types.ts';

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

function runPageScript(script, pageState) {
  return new Promise((resolve, reject) => {
    const window = {
      __nekoriWebViewDocument: {
        send(payload) {
          resolve(JSON.stringify(payload));
        },
      },
    };
    const sandbox = {
      window,
      globalThis: undefined,
      location: { href: pageState.url },
      document: {
        title: pageState.title ?? '',
        documentElement: { outerHTML: pageState.html ?? '' },
        querySelectorAll(selector) {
          return pageState.matchedSelectors?.includes(selector)
            ? [{ textContent: 'matched content' }]
            : [];
        },
      },
      performance:
        pageState.performance !== undefined
          ? pageState.performance
          : {
              getEntriesByType(type) {
                if (type !== 'navigation') return [];
                if (pageState.navEntry === null) return [];
                return [
                  pageState.navEntry ?? {
                    responseStatus: pageState.responseStatus,
                  },
                ];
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

test('allowedOrigin is validated, normalized and forwarded to backend.open', async () => {
  const owner = scope();
  const opened = [];
  const backend = {
    async open(_id, options) {
      opened.push(options);
    },
    async command() {
      return null;
    },
    async close() {},
  };
  const api = createWebViewAPI(backend, owner.value);
  await api.run({}, () => 1);
  assert.equal('allowedOrigin' in opened[0], false);
  await api.run(
    { allowedOrigin: 'https://Example.COM:443/path?a=1#h' },
    () => 2,
  );
  assert.equal(opened[1].allowedOrigin, 'https://example.com');
  await api.run({ allowedOrigin: 'http://example.com:80/read' }, () => 3);
  assert.equal(opened[2].allowedOrigin, 'http://example.com');
  await api.run({ allowedOrigin: 'https://example.com:8443/read' }, () => 4);
  assert.equal(opened[3].allowedOrigin, 'https://example.com:8443');

  const failingBackend = {
    async open() {
      assert.fail('must not open for invalid allowedOrigin');
    },
    async command() {
      return null;
    },
    async close() {},
  };
  const strictApi = createWebViewAPI(failingBackend, owner.value);
  for (const invalid of [
    '',
    'not-a-url',
    'ftp://example.com',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:pass@example.com',
    'https://user@example.com',
    'https://:pass@example.com',
    'http://example.com:0',
    'https://example.com:0/read',
    'https://example.com:000/read',
  ]) {
    await assert.rejects(
      strictApi.run({ allowedOrigin: invalid }, () => 0),
      TypeError,
    );
  }
});

test('fetchViaWebview forwards normalized allowedOrigin for hidden and visible challenge runs without in-page setTimeout', async () => {
  const owner = scope();
  const opened = [];
  const evalScripts = [];
  let sessionIndex = 0;
  let challengeSnapshots = 0;
  const pageSessions = new Map();
  const backend = {
    async open(id, options) {
      opened.push(options);
      pageSessions.set(id, ++sessionIndex);
    },
    async command(id, command) {
      const session = pageSessions.get(id);
      if (command.kind === 'load') {
        return JSON.stringify({ status: session === 1 ? 403 : 200 });
      }
      if (command.kind === 'show' || command.kind === 'hide') return null;
      if (command.kind === 'evaluate') {
        evalScripts.push(command.script);
        if (session === 1) {
          return runPageScript(command.script, {
            url: 'https://novel.example.com/ch1',
            title: 'Just a moment...',
            html: '<html><head><title>Just a moment...</title></head></html>',
            responseStatus: 403,
          });
        }
        if (session === 2) {
          challengeSnapshots++;
          const solved = challengeSnapshots >= 2;
          return runPageScript(command.script, {
            url: 'https://novel.example.com/ch1',
            title: solved ? 'Chapter 1' : 'Just a moment...',
            html: solved
              ? '<html><head><title>Chapter 1</title></head><body>ok</body></html>'
              : '<html><head><title>Just a moment...</title></head></html>',
            responseStatus: solved ? 200 : 403,
          });
        }
        return runPageScript(command.script, {
          url: 'https://novel.example.com/ch1',
          title: 'Chapter 1',
          html: '<html><head><title>Chapter 1</title></head><body>ok</body></html>',
          responseStatus: 200,
        });
      }
      return null;
    },
    async close(id) {
      pageSessions.delete(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const fetchViaWebview = createLNReaderWebViewFetch(
    api,
    () => 'https://Novel.Example.com:443/home',
  );
  const res = await fetchViaWebview('https://novel.example.com/ch1', {
    settleMs: 15,
    timeoutMs: 5000,
  });
  assert.equal(res.ok, true);
  assert.equal(res.title, 'Chapter 1');
  assert.equal(opened.length, 3);
  assert.deepEqual(
    opened.map(entry => entry.allowedOrigin),
    [
      'https://novel.example.com',
      'https://novel.example.com',
      'https://novel.example.com',
    ],
  );
  assert.equal(challengeSnapshots, 2);
  // 1 hidden snapshot + 2 challenge poll snapshots + 1 final hidden snapshot; 0 settle/poll setTimeout evaluations.
  assert.equal(evalScripts.length, 4);
  for (const script of evalScripts) {
    assert.equal(script.includes('setTimeout(resolve'), false);
  }
});

test('fetchViaWebview uses navigation responseStatus >= 100 and falls back to webViewHttpStatus when 0, undefined or negative', async () => {
  const owner = scope();
  let nextLoadStatus = 403;
  let nextPageState = {
    url: 'https://example.com/chapter',
    title: 'Chapter',
    html: '<html><body><div id="content">Hello</div></body></html>',
    responseStatus: 200,
    matchedSelectors: ['#content'],
  };
  const backend = {
    async open() {},
    async command(_id, command) {
      if (command.kind === 'load') {
        return nextLoadStatus === null
          ? null
          : JSON.stringify({ status: nextLoadStatus });
      }
      if (command.kind === 'evaluate') {
        return runPageScript(command.script, nextPageState);
      }
      return null;
    },
    async close() {},
  };
  const api = createWebViewAPI(backend, owner.value);
  const fetchViaWebview = createLNReaderWebViewFetch(
    api,
    () => 'https://example.com',
  );

  // Valid navigation responseStatus (200) overrides stale load status (403).
  const recovered = await fetchViaWebview('https://example.com/chapter', {
    settleMs: 0,
  });
  assert.equal(recovered.ok, true);

  // Valid navigation responseStatus (503) overrides load status (200).
  nextLoadStatus = 200;
  nextPageState = { ...nextPageState, responseStatus: 503 };
  await assert.rejects(
    fetchViaWebview('https://example.com/chapter', { settleMs: 0 }),
    /HTTP 503/,
  );

  // Fallback to webViewHttpStatus (404) when navigation responseStatus is 0, undefined or < 0.
  nextLoadStatus = 404;
  for (const invalidNavStatus of [0, undefined, -1, 99]) {
    nextPageState = { ...nextPageState, responseStatus: invalidNavStatus };
    await assert.rejects(
      fetchViaWebview('https://example.com/chapter', { settleMs: 0 }),
      /HTTP 404/,
    );
    const withSelector = await fetchViaWebview('https://example.com/chapter', {
      waitForSelector: '#content',
      settleMs: 0,
    });
    assert.equal(withSelector.ok, false);
  }

  // Fallback to 0 when navigation responseStatus is 0 and load returned no status.
  nextLoadStatus = null;
  nextPageState = { ...nextPageState, responseStatus: 0 };
  const unknownStatus = await fetchViaWebview('https://example.com/chapter', {
    settleMs: 0,
  });
  assert.equal(unknownStatus.ok, true);
});

test('fetchViaWebview returns ok: false for status >= 400 with matched selector and on failed/cancelled challenge', async () => {
  const owner = scope();
  const listeners = new Map();
  let mode = 'selector-500';
  let openCount = 0;
  const backend = {
    async open() {
      openCount++;
    },
    async command(id, command) {
      if (command.kind === 'load') {
        const status =
          mode === 'selector-500' ? 500 : mode === 'timeout-503' ? 503 : 403;
        return JSON.stringify({ status });
      }
      if (command.kind === 'show') {
        if (mode === 'no-activity-403') {
          throw new Error('WEBVIEW_NO_ACTIVITY: no foreground activity');
        }
        if (mode === 'cancel-403') {
          setTimeout(
            () =>
              listeners.get(id)?.('WEBVIEW_USER_CANCELLED', 'closed by user'),
            10,
          );
        }
        if (mode === 'timeout-503') {
          throw new WebViewError('WEBVIEW_TIMEOUT', 'challenge timed out');
        }
        return null;
      }
      if (command.kind === 'evaluate') {
        if (mode === 'selector-500') {
          return runPageScript(command.script, {
            url: 'https://example.com/err',
            title: 'Server Error',
            html: '<html><body><div id="content">500 Error</div></body></html>',
            responseStatus: 500,
            matchedSelectors: ['#content'],
          });
        }
        const status = mode === 'timeout-503' ? 503 : 403;
        return runPageScript(command.script, {
          url: 'https://example.com/cf',
          title: 'Just a moment...',
          html: '<html><head><title>Just a moment...</title></head></html>',
          responseStatus: status,
        });
      }
      return null;
    },
    async close() {},
    onClosed(id, listener) {
      listeners.set(id, listener);
      return () => listeners.delete(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const fetchViaWebview = createLNReaderWebViewFetch(
    api,
    () => 'https://example.com',
  );

  // 500 error page matching waitForSelector must still return ok: false.
  mode = 'selector-500';
  const selectorErr = await fetchViaWebview('https://example.com/err', {
    waitForSelector: '#content',
    settleMs: 0,
  });
  assert.equal(selectorErr.ok, false);

  // 403 challenge cancelled by user must return ok: false.
  mode = 'cancel-403';
  const cancelled = await fetchViaWebview('https://example.com/cf', {
    settleMs: 0,
  });
  assert.equal(cancelled.ok, false);

  // 503 challenge timing out must return ok: false.
  mode = 'timeout-503';
  const timedOut = await fetchViaWebview('https://example.com/cf', {
    settleMs: 0,
  });
  assert.equal(timedOut.ok, false);

  // 403 challenge with WEBVIEW_NO_ACTIVITY must return ok: false.
  mode = 'no-activity-403';
  const noActivity = await fetchViaWebview('https://example.com/cf', {
    settleMs: 0,
  });
  assert.equal(noActivity.ok, false);
  assert.equal(openCount, 7);
});

test('fetchViaWebview returns ok: false for HTTP 200 challenge when challenge is cancelled, times out, or has no activity', async () => {
  const owner = scope();
  const listeners = new Map();
  let mode = 'cancel';
  const backend = {
    async open() {},
    async command(id, command) {
      if (command.kind === 'load') {
        return JSON.stringify({ status: 200 });
      }
      if (command.kind === 'show') {
        if (mode === 'no-activity') {
          throw new Error('WEBVIEW_NO_ACTIVITY: no foreground activity');
        }
        if (mode === 'timeout') {
          throw new WebViewError('WEBVIEW_TIMEOUT', 'challenge timed out');
        }
        setTimeout(
          () => listeners.get(id)?.('WEBVIEW_USER_CANCELLED', 'closed by user'),
          10,
        );
        return null;
      }
      if (command.kind === 'evaluate') {
        return runPageScript(command.script, {
          url: 'https://example.com/waf',
          title: 'Just a moment...',
          html: '<html><head><title>Just a moment...</title></head></html>',
          responseStatus: 200,
        });
      }
      return null;
    },
    async close() {},
    onClosed(id, listener) {
      listeners.set(id, listener);
      return () => listeners.delete(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const fetchViaWebview = createLNReaderWebViewFetch(
    api,
    () => 'https://example.com',
  );

  for (const failureMode of ['cancel', 'timeout', 'no-activity']) {
    mode = failureMode;
    const response = await fetchViaWebview('https://example.com/waf', {
      settleMs: 0,
    });
    assert.equal(response.ok, false);
    assert.equal(response.title, 'Just a moment...');
  }
});

test('fetchViaWebview retries snapshot on WEBVIEW_NAVIGATION_CHANGED in hidden read and challenge poll', async () => {
  const owner = scope();
  let hiddenAttempts = 0;
  let challengeAttempts = 0;
  let sessionCount = 0;
  const pageSessions = new Map();
  const backend = {
    async open(id) {
      pageSessions.set(id, ++sessionCount);
    },
    async command(id, command) {
      const session = pageSessions.get(id);
      if (command.kind === 'load') {
        return JSON.stringify({ status: session === 1 ? 403 : 200 });
      }
      if (command.kind === 'show' || command.kind === 'hide') return null;
      if (command.kind === 'evaluate') {
        if (session === 1) {
          hiddenAttempts++;
          if (hiddenAttempts === 1)
            throw new Error('WEBVIEW_NAVIGATION_CHANGED');
          if (hiddenAttempts === 2)
            throw new WebViewError('WEBVIEW_NAVIGATION_CHANGED', 'navigated');
          return runPageScript(command.script, {
            url: 'https://example.com/ch1',
            title: 'Just a moment...',
            html: '<html><head><title>Just a moment...</title></head></html>',
            responseStatus: 403,
          });
        }
        if (session === 2) {
          challengeAttempts++;
          if (challengeAttempts === 1)
            throw new Error('WEBVIEW_NAVIGATION_CHANGED: redirect');
          return runPageScript(command.script, {
            url: 'https://example.com/ch1',
            title: 'Chapter 1',
            html: '<html><head><title>Chapter 1</title></head><body>ok</body></html>',
            responseStatus: 200,
          });
        }
        return runPageScript(command.script, {
          url: 'https://example.com/ch1',
          title: 'Chapter 1',
          html: '<html><head><title>Chapter 1</title></head><body>ok</body></html>',
          responseStatus: 200,
        });
      }
      return null;
    },
    async close(id) {
      pageSessions.delete(id);
    },
  };
  const api = createWebViewAPI(backend, owner.value);
  const fetchViaWebview = createLNReaderWebViewFetch(
    api,
    () => 'https://example.com',
  );
  const res = await fetchViaWebview('https://example.com/ch1', {
    settleMs: 15,
    timeoutMs: 5000,
  });
  assert.equal(res.ok, true);
  assert.equal(res.title, 'Chapter 1');
  assert.equal(hiddenAttempts, 3);
  assert.equal(challengeAttempts, 2);

  // Repeated WEBVIEW_NAVIGATION_CHANGED past deadline rejects with WEBVIEW_TIMEOUT.
  const stuckBackend = {
    async open() {},
    async command(_id, command) {
      if (command.kind === 'load') return JSON.stringify({ status: 200 });
      if (command.kind === 'evaluate')
        throw new Error('WEBVIEW_NAVIGATION_CHANGED');
      return null;
    },
    async close() {},
  };
  const stuckFetch = createLNReaderWebViewFetch(
    createWebViewAPI(stuckBackend, owner.value),
    () => 'https://example.com',
  );
  await assert.rejects(
    stuckFetch('https://example.com/ch1', { settleMs: 0, timeoutMs: 80 }),
    error => error.code === 'WEBVIEW_TIMEOUT',
  );
});

test('createPage enforces allowedOrigin before backend calls and rejects port 0 URLs', async () => {
  const owner = scope();
  const commands = [];
  const backend = {
    async open() {},
    async command(_id, command) {
      commands.push(command);
      return JSON.stringify({ status: 200 });
    },
    async close() {},
  };
  const api = createWebViewAPI(backend, owner.value);

  await api.run({ allowedOrigin: 'https://Example.COM:443/start' }, async page => {
    await assert.rejects(
      page.load('https://evil.example.com/page'),
      error =>
        error instanceof WebViewError &&
        error.code === 'WEBVIEW_NAVIGATION_BLOCKED',
    );
    await assert.rejects(
      page.loadHtml('<p>x</p>', { baseURL: 'http://example.com/page' }),
      error =>
        error instanceof WebViewError &&
        error.code === 'WEBVIEW_NAVIGATION_BLOCKED',
    );
    await assert.rejects(page.load('https://example.com:0/page'), TypeError);
    await assert.rejects(
      page.loadHtml('<p>x</p>', { baseURL: 'https://example.com:0/page' }),
      TypeError,
    );
    assert.equal(commands.length, 0);

    await page.load('https://example.com:443/allowed');
    await page.loadHtml('<p>ok</p>', {
      baseURL: 'https://EXAMPLE.COM/allowed-html',
    });
    assert.equal(commands.length, 2);
  });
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

test('fetchViaWebview returns ok: false when retry still has challenge HTML, waits through blank HTML in challenge poll, handles WEBVIEW_ACTIVITY_DESTROYED, and rejects invalid site origins safely', async () => {
  const owner = scope();

  // 1. Challenge poll ignores blank intermediate HTML and retry still returning HTTP 200 challenge returns ok: false.
  let sessionCount = 0;
  let challengeSnapshots = 0;
  const sessions = new Map();
  const persistentChallengeBackend = {
    async open(id) {
      sessions.set(id, ++sessionCount);
    },
    async command(id, command) {
      const session = sessions.get(id);
      if (command.kind === 'load') return JSON.stringify({ status: 200 });
      if (command.kind === 'show' || command.kind === 'hide') return null;
      if (command.kind === 'evaluate') {
        if (session === 2) {
          challengeSnapshots++;
          if (challengeSnapshots === 1) {
            return runPageScript(command.script, {
              url: 'https://example.com/ch1',
              title: '',
              html: '   \n  ',
              responseStatus: 200,
            });
          }
          if (challengeSnapshots === 2) {
            return runPageScript(command.script, {
              url: 'https://example.com/ch1',
              title: 'Just a moment...',
              html: '<html><head><title>Just a moment...</title></head></html>',
              responseStatus: 200,
            });
          }
          return runPageScript(command.script, {
            url: 'https://example.com/ch1',
            title: 'Solved temporarily',
            html: '<html><body>ok</body></html>',
            responseStatus: 200,
          });
        }
        return runPageScript(command.script, {
          url: 'https://example.com/ch1',
          title: 'Just a moment...',
          html: '<html><head><title>Just a moment...</title></head></html>',
          responseStatus: 200,
        });
      }
      return null;
    },
    async close(id) {
      sessions.delete(id);
    },
  };
  const persistentFetch = createLNReaderWebViewFetch(
    createWebViewAPI(persistentChallengeBackend, owner.value),
    () => 'https://example.com',
  );
  const retriedChallenge = await persistentFetch('https://example.com/ch1', {
    settleMs: 0,
    timeoutMs: 5000,
  });
  assert.equal(challengeSnapshots, 3);
  assert.equal(retriedChallenge.ok, false);
  assert.equal(retriedChallenge.title, 'Just a moment...');

  // 2. WEBVIEW_ACTIVITY_DESTROYED returns original snapshot with ok: false.
  const listeners = new Map();
  const destroyedBackend = {
    async open() {},
    async command(id, command) {
      if (command.kind === 'load') return JSON.stringify({ status: 200 });
      if (command.kind === 'show') {
        setTimeout(
          () =>
            listeners.get(id)?.(
              'WEBVIEW_ACTIVITY_DESTROYED',
              'WebView Activity was destroyed',
            ),
          10,
        );
        return null;
      }
      if (command.kind === 'evaluate') {
        return runPageScript(command.script, {
          url: 'https://example.com/waf',
          title: 'Just a moment...',
          html: '<html><head><title>Just a moment...</title></head></html>',
          responseStatus: 200,
        });
      }
      return null;
    },
    async close() {},
    onClosed(id, listener) {
      listeners.set(id, listener);
      return () => listeners.delete(id);
    },
  };
  const destroyedFetch = createLNReaderWebViewFetch(
    createWebViewAPI(destroyedBackend, owner.value),
    () => 'https://example.com',
  );
  const destroyedRes = await destroyedFetch('https://example.com/waf', {
    settleMs: 0,
  });
  assert.equal(destroyedRes.ok, false);

  // 3. Invalid site configuration rejects with cross-origin error, not raw TypeError.
  const noopApi = createWebViewAPI(
    {
      async open() {
        assert.fail('must not open for invalid site');
      },
      async command() {
        return null;
      },
      async close() {},
    },
    owner.value,
  );
  for (const badSite of [
    'not-a-url',
    'ftp://example.com',
    'https://user:pass@example.com',
    'https://example.com:0',
  ]) {
    const fetchForBadSite = createLNReaderWebViewFetch(noopApi, () => badSite);
    await assert.rejects(
      fetchForBadSite('https://example.com/ch1'),
      error =>
        !(error instanceof TypeError) &&
        /cross-origin URL is not allowed/.test(error.message),
    );
  }
});
