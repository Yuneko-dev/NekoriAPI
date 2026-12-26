import init from '../src/index.ts';
import { v3Source } from './plugin-fixtures.mjs';

export const drain = () => new Promise(resolve => setImmediate(resolve));
export const rpc = (runtime, method, args = {}, options) =>
  runtime.call(`plugin.${method}`, { id: 'fixture', ...args }, options);

// Node's mock timers do not advance performance.now(). Keep the production
// scheduler's monotonic clock and timers together without waiting on wall time.
export function clock(t) {
  let now = 0,
    next = 1;
  const timers = new Map();
  const original = {
    now: Object.getOwnPropertyDescriptor(performance, 'now'),
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => now,
  });
  globalThis.setTimeout = (callback, delay = 0, ...args) => {
    const id = next++;
    timers.set(id, {
      at: now + Math.max(0, delay),
      callback: () => callback(...args),
    });
    return id;
  };
  globalThis.clearTimeout = id => timers.delete(id);
  t.after(() => {
    if (original.now) Object.defineProperty(performance, 'now', original.now);
    else delete performance.now;
    globalThis.setTimeout = original.setTimeout;
    globalThis.clearTimeout = original.clearTimeout;
  });
  return {
    now: () => now,
    pending: () => timers.size,
    async advance(ms) {
      await drain();
      const end = now + ms;
      for (let count = 0; count < 10000; count++) {
        const first = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!first) {
          now = end;
          await drain();
          return;
        }
        const [id, timer] = first;
        timers.delete(id);
        now = timer.at;
        timer.callback();
        await drain();
      }
      throw new Error('Timer queue did not settle');
    },
  };
}

export const fetchingMethods = `
  async search({ctx,query}) {
    await ctx.fetch(ctx.baseUrl+'/'+query);
    return {items:[],hasNextPage:false};
  },
  async chapter({ctx,path}) {
    await ctx.fetch(ctx.baseUrl+'/'+path);
    return {state:'ready',html:'<p>done</p>'};
  },
`;

export async function fixture(t, rateLimits, options = {}) {
  const time = clock(t),
    calls = [];
  const runtime = init({
    ...options.bindings,
    fetch(input, init) {
      calls.push({
        input,
        init,
        at: time.now(),
        url: typeof input === 'string' ? input : input.url,
      });
      return (
        options.fetch?.(input, init) ?? Promise.resolve(new Response('ok'))
      );
    },
  });
  const code = v3Source({
    methods: `rateLimits:${rateLimits},${fetchingMethods}${
      options.methods ?? ''
    }`,
  });
  await runtime.load('fixture', code);
  return { runtime, calls, time, code };
}
