import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

async function fixture(fetcher, buffered) {
  let fetch;
  const runtime = init({
    fetch: buffered
      ? Object.assign(fetcher, { responseBodyBuffered: true })
      : fetcher,
    modules: capabilities => {
      fetch = capabilities.fetch;
      return {};
    },
  });
  await runtime.load('fixture', v3Source());
  return { fetch, unload: () => runtime.remove('fixture') };
}

test('completed module fetches neither retain caller listeners nor wrap responses', async () => {
  for (const buffered of [false, true]) {
    const parent = new AbortController();
    let last, child;
    const api = await fixture(async (_input, init) => {
      child = init.signal;
      return (last = new Response('ok'));
    }, buffered);
    try {
      for (let i = 0; i < 48; i++) {
        const response = await api.fetch('https://fixture.invalid', {
          signal: parent.signal,
        });
        assert.equal(response, last);
        assert.equal(await response.text(), 'ok');
        assert.equal(getEventListeners(parent.signal, 'abort').length, 0);
      }
      assert.ok(!child.aborted);
    } finally {
      await api.unload();
    }
  }
});

test('buffered transport keeps caller and generation cancellation until DONE, including a Request signal', async () => {
  for (const owner of ['caller', 'generation', 'failure']) {
    const caller = new AbortController(),
      req = new Request('https://fixture.invalid', { signal: caller.signal });
    let child, entered, reject;
    const started = new Promise(r => (entered = r));
    const api = await fixture((input, init) => {
      assert.equal(input, req);
      child = init.signal;
      entered();
      return new Promise((_, r) => (reject = r));
    }, true);
    const call = api.fetch(req, Object.freeze({ signal: null }));
    const failure = assert.rejects(
      call,
      owner === 'failure' ? /synthetic/ : /abort|cancel|closed/i,
    );
    await started;
    assert.equal(child.aborted, false);
    if (owner === 'caller') caller.abort();
    else if (owner === 'generation') await api.unload();
    else reject(Error('synthetic'));
    await failure;
    if (owner !== 'failure') assert.equal(child.aborted, true);
    assert.equal(getEventListeners(req.signal, 'abort').length, 0);
    if (owner !== 'generation') await api.unload();
  }
});

test(
  'streaming module fetch keeps unread, cloned and partially read bodies cancellable after headers',
  { timeout: 5000 },
  async t => {
    const server = createServer((_req, res) => {
      res.writeHead(200);
      res.write('pending');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    for (const owner of ['caller', 'generation']) {
      const parent = new AbortController(),
        api = await fixture(fetch, false);
      const response = await api.fetch(
        'http://127.0.0.1:' + server.address().port,
        { signal: parent.signal },
      );
      const clone = response.clone(),
        reader = response.body.getReader();
      assert.equal(
        new TextDecoder().decode((await reader.read()).value),
        'pending',
      );
      const reading = assert.rejects(reader.read());
      if (owner === 'caller') parent.abort();
      else await api.unload();
      await reading;
      await assert.rejects(clone.text());
      if (owner === 'caller') await api.unload();
    }
  },
);

test('structural caller signals reuse one compatibility link on streaming hosts and none after buffered completion', async () => {
  for (const buffered of [false, true]) {
    const ac = new AbortController();
    const signal = {
      get aborted() {
        return ac.signal.aborted;
      },
      get reason() {
        return ac.signal.reason;
      },
      addEventListener: ac.signal.addEventListener.bind(ac.signal),
      removeEventListener: ac.signal.removeEventListener.bind(ac.signal),
    };
    const api = await fixture(async () => new Response('ok'), buffered);
    try {
      for (let i = 0; i < 8; i++)
        assert.equal(
          await (await api.fetch('https://fixture.invalid', { signal })).text(),
          'ok',
        );
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(
        getEventListeners(ac.signal, 'abort').length,
        buffered ? 0 : 1,
      );
    } finally {
      await api.unload();
    }
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
  }
});

test('an unavailable AbortSignal.any preserves a pending stream without changing the caller RequestInit', async t => {
  const orig = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  Object.defineProperty(AbortSignal, 'any', { ...orig, value: undefined });
  t.after(() => Object.defineProperty(AbortSignal, 'any', orig));
  const ac = new AbortController();
  const proto = {
    get headers() {
      assert.equal(this, options);
      return { 'X-Test': 'a' };
    },
  };
  const options = Object.freeze(
    Object.assign(Object.create(proto), { signal: ac.signal }),
  );
  let controller, child;
  const api = await fixture(async (_url, init) => {
    child = init.signal;
    assert.equal(init.headers['X-Test'], 'a');
    return new Response(
      new ReadableStream({
        start(c) {
          controller = c;
          child.addEventListener('abort', () => c.error(child.reason), {
            once: true,
          });
        },
      }),
    );
  }, false);
  try {
    const res = await api.fetch('https://fixture.invalid', options);
    const clone = res.clone();
    controller.enqueue(new Uint8Array([65]));
    const rd = res.body.getReader();
    assert.equal((await rd.read()).value[0], 65);
    const reason = Error('caller stopped');
    const read = assert.rejects(rd.read(), e => e === reason);
    ac.abort(reason);
    await read;
    await assert.rejects(clone.text());
    assert.equal(child.reason, reason);
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
    await assert.rejects(api.fetch('https://fixture.invalid', options));
  } finally {
    await api.unload();
  }
});
test('an actual @libs/fetch import releases the shared caller across completed plugin calls', async () => {
  const { registerHooks } = await import('node:module');
  const shim = registerHooks({
    resolve(specifier, context, next) {
      return specifier === 'react-native-nitro-buffer'
        ? { url: 'node:buffer', shortCircuit: true }
        : next(specifier, context);
    },
  });
  let createFetchHelpers;
  try {
    ({ createFetchHelpers } = await import(
      '../src/react-native/create-fetch.ts'
    ));
  } finally {
    shim.deregister();
  }
  const caller = new AbortController();
  let calls = 0;
  const host = {
    fetch: Object.assign(
      function (url, init) {
        assert.equal(this, host);
        assert.equal(url, 'https://example.org');
        assert.ok(init.signal instanceof AbortSignal);
        calls++;
        return Promise.resolve(new Response('ok'));
      },
      { responseBodyBuffered: true },
    ),
    modules: ({ fetch }) => ({
      '@libs/fetch': createFetchHelpers(() => 'Nekori fixture', fetch),
      '@fixture/caller': { signal: caller.signal },
    }),
  };
  const runtime = init(host);
  await runtime.load(
    'fixture',
    v3Source({
      methods: `
    async search({ctx,query}) {
      const {fetchApi}=require('@libs/fetch');
      const {signal}=require('@fixture/caller');
      const text=await (await fetchApi(ctx.baseUrl,{signal})).text();
      return {items:[{path:query,title:text}],hasNextPage:false};
    },`,
    }),
  );
  try {
    for (let i = 0; i < 8; i++) {
      const result = await runtime.call('plugin.search', {
        id: 'fixture',
        query: 'probe',
        page: 1,
      });
      assert.equal(result.items[0].title, 'ok');
      assert.equal(getEventListeners(caller.signal, 'abort').length, 0);
    }
    assert.equal(calls, 8);
  } finally {
    await runtime.remove('fixture');
  }
});
