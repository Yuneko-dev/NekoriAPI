import type { JsonValue } from '../sdk/input-types';
export const WEBVIEW_TRANSPORT = '__nekoriWebViewTransport';
const STATE = '__nekoriWebViewDocument';

/** Runs synchronously before site scripts. Each real document owns a new generation. */
export function webViewBootstrap(): string {
  return `(() => {
    if (window !== window.top) return;
    const bridge = window.${WEBVIEW_TRANSPORT};
    const post = bridge.postMessage.bind(bridge);
    const stringify = JSON.stringify.bind(JSON);
    const id = Date.now().toString(36) + ':' + Math.random().toString(36).slice(2);
    const send = value => post(stringify({ ...value, documentId: id }));
    Object.defineProperty(window, '${STATE}', { value: Object.freeze({ id, send }) });
    send({ kind: 'boot' });
    document.addEventListener('DOMContentLoaded', () => send({ kind: 'domcontentloaded' }), { once: true });
    window.addEventListener('load', () => send({ kind: 'load' }), { once: true });
  })();`;
}

export function webViewInitScript(
  source: string,
  args: JsonValue = null,
): string {
  if (typeof source !== 'string')
    throw new TypeError('WebView script must be JavaScript text');
  return `if (window === window.top) { (function(args) {\n${source}\n})(${JSON.stringify(
    args,
  )}); }\n`;
}

/** Native evaluates this text directly; no Function constructor or page eval is needed. */
export function webViewEvaluation(
  requestId: string,
  source: string,
  args: JsonValue = null,
  timeout?: number,
): string {
  if (typeof source !== 'string')
    throw new TypeError('WebView script must be JavaScript text');
  return `(() => {
    const state = window.${STATE};
    if (!state) return;
    const requestId = ${JSON.stringify(requestId)};
    const operation = (async function(args) {\n${source}\n})(${JSON.stringify(
    args,
  )});
    let timer;
    const timeout = ${timeout === undefined ? 'null' : JSON.stringify(timeout)};
    const result = timeout === null ? operation : Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('WebView condition timed out'), {code:'WEBVIEW_TIMEOUT'})), timeout);
    })]);
    result.then(value => {
      clearTimeout(timer);
      try {
        const seen = new Set();
        function json(input) {
          if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
          if (typeof input === 'number' && Number.isFinite(input)) return input;
          if (typeof input !== 'object' || seen.has(input)) throw new Error('WebView result must be JSON');
          const proto = Object.getPrototypeOf(input);
          if (!Array.isArray(input) && proto !== Object.prototype && proto !== null) throw new Error('WebView result must be JSON');
          seen.add(input);
          const result = Array.isArray(input) ? input.map(json) : Object.fromEntries(Object.entries(input).map(([k,v]) => [k,json(v)]));
          seen.delete(input);
          return result;
        }
        state.send({ kind: 'result', requestId, ok: true, value: value === undefined ? null : json(value) });
      } catch(error) {
        state.send({ kind: 'result', requestId, ok: false, error: String(error.message || error) });
      }
    }, error => { clearTimeout(timer); state.send({ kind: 'result', requestId, ok: false, code: error?.code === 'WEBVIEW_TIMEOUT' ? 'WEBVIEW_TIMEOUT' : 'WEBVIEW_SCRIPT', error: String(error && error.message || error) }); });
  })();`;
}
