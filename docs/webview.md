# Plugin WebView API

Use `@nekori/webview` inside a plugin operation when you need a browser DOM, browser APIs or
user interaction. It is a virtual module supplied by the runtime. Leave it external in the
CommonJS bundle. `nekori-plugins` supplies the TypeScript declaration in `src/nekori/webview.ts`
using `WebViewAPI` from `@nekori/api/plugin`; its builder rejects `@libs/webview`.

This page belongs to the source operation, separate from the [reader document and player](../packages/api/README.md#chapters-and-media).
Await the task and pass `ctx.signal` to link it to caller cancellation. For example:

```ts
import type { Context } from '@nekori/api/plugin';
import { webview } from '@nekori/webview';

export function readExample(ctx: Context) {
  return webview.run(
    { signal: ctx.signal, timeout: 30_000 },
    async page => {
      await page.addInitScript('window.startedEarly = true;');
      await page.loadHtml('<p id="chapter">Example</p>', {
        baseURL: ctx.baseUrl + '/example',
      });
      await page.waitFor('return !!document.querySelector(args.selector);', {
        selector: '#chapter',
      });
      return page.evaluate<{ html: string; early: boolean }>(
        'await Promise.resolve(); return { html: document.body.innerHTML, early: window.startedEarly };',
      );
    },
  );
}
```

## Eight APIs

- `webview.run(options, callback)`: one owned page, hidden initially; closes on callback completion, failure, timeout, source retirement or cancellation. Default overall timeout 30,000 ms, including creation and interaction; zero expires immediately. Optional `userAgent`, otherwise host default. Optional `allowedOrigin` (credential-free HTTP(S) origin with port 1–65535) restricts `page.load` and `page.loadHtml` to that normalized origin (`WEBVIEW_NAVIGATION_BLOCKED` on mismatch) and is forwarded to the backend.
- `page.load(url, {headers?,waitUntil?})`: HTTP(S) GET navigation. Default `domcontentloaded`; also accepts `load`. Redirects are followed. HTTP error pages remain readable; network errors reject. Headers are navigation headers, not a promise of headers on every browser request.
- `page.loadHtml(html, {baseURL,waitUntil?})`: supplied HTML with an explicit HTTP(S) origin/base URL. Does not fetch that document URL. Subresources may use the network.
- `page.evaluate<T>(script, args?)`: script is a JavaScript async-function **body**, with `args` as JSON; supports `await` and `return`. Returns JSON only; absent return becomes null. DOM nodes, functions, BigInt, non-finite numbers, cycles and binary/native handles reject. Generic T provides author typing, not runtime shape validation.
- `page.waitFor(script,args?,{timeout?,interval?})`: waits for a truthy result; default timeout 30,000 ms and interval 100 ms, bounded by the enclosing run. Sequential evaluations, including Promise predicates. Retries after document navigation; script failures reject.
- `page.show()`: presents the same live page for interaction. User closing the UI cancels the task. Android requires a foreground Activity.
- `page.hide()`: hides that page while preserving its document. Does not call global WebView pauseTimers. Background execution remains subject to the OS/browser.
- `page.addInitScript(script,args?)`: synchronous JavaScript body, registered before navigation. Runs in registration order before site JavaScript, for subsequent top-level documents only. Does not wait for asynchronous work or undo prior script effects.

Scripts are strings: Hermes `Function.prototype.toString` does not portably serialize callbacks.
Pass JSON data through `args` (omitted means `null`); page code cannot capture plugin variables.
Timeouts and intervals are finite milliseconds from 0 to 2,147,483,647; the polling interval must
be greater than zero. Await navigation before evaluating. A page handle expires when `run` ends.

Both `load` and `loadHtml` require credential-free HTTP(S) URLs with valid ports (1–65535). When
`allowedOrigin` is set on `run`, both methods reject mismatched origins with
`WEBVIEW_NAVIGATION_BLOCKED` before calling the backend, and hosts receive the normalized origin to
restrict document navigation and messaging. A host opting in to
[permission checks](../packages/api/README.md#permissions-and-document-storage) also checks the
initial URL or `baseURL`. Permission checks alone do not limit browser redirects or subresource
requests.

## WASM and storage

Use browser `WebAssembly.instantiate` from evaluate and keep module/instance state inside that page. Convert results to JSON explicitly. CSP/CORS, WASM feature support and memory limits still apply; threads/WASI/native ABI are not supplied by this API. Cookies use the host browser session; plugin database storage is separate from website local/session storage. There is no promise of an isolated profile or network sandbox.

## LNReader

The runtime adds `fetchViaWebview(url, {waitForSelector?,timeoutMs?,settleMs?,userAgent?})` to
`@libs/fetch`. The [adapter](../packages/api/src/webview/lnreader.ts) returns `{ok,url,html,title}`
with rendered document HTML, not a fetch `Response`. The initial URL and snapshot URL must share
the configured site's origin. Each hidden read waits for `load` and has its own 15,000 ms default
budget, including a default 300 ms settle delay.

With a selector, `ok` means at least one match had nonblank text. A selector timeout can still
return `ok:false` if time remains to capture the page; the overall deadline rejects. Without a
selector, ordinary reported HTTP errors reject. If the snapshot looks like a challenge, the adapter
can open a separate visible page for up to 180,000 ms, polling until the page has nonblank
non-challenge HTML, then retry the hidden read once. User cancellation, timeout, missing Activity or
destroyed Activity during that prompt returns the original snapshot with `ok: false`. If the single
hidden retry still returns challenge HTML (even with HTTP 200), the adapter returns that snapshot
with `ok: false`. This is bounded interaction, not an automatic solver.

## Host implementation and limits

Inject `init({ webview: backend })` using the [WebViewBackend type](../packages/api/src/webview/types.ts)
from `@nekori/api`. Without a backend the module still resolves but `run` rejects with
`WEBVIEW_UNAVAILABLE`. NekoriAPI owns [task cleanup](../packages/api/src/webview/api.ts),
[page commands](../packages/api/src/webview/page.ts) and [browser scripts](../packages/api/src/webview/scripts.ts).

- `open(id, {bootstrap,userAgent?,allowedOrigin?})` creates a hidden page. Install the bootstrap
  before site scripts. When present, `allowedOrigin` is a normalized HTTP(S) origin.
- `command(id, command)` handles navigation, evaluation, init scripts and visibility. `waitFor` is
  implemented in shared code. Return serialized evaluation results with matching request IDs;
  reject results from a retired document. `load` can report a serialized `{status}`.
- `onClosed` optionally reports native closure and returns an unsubscribe function. Make `close(id)`
  safe to repeat, including when timeout or cancellation races native page creation.

Android's `PluginWebViewBackend` requires AndroidX `DOCUMENT_START_SCRIPT` and `WEB_MESSAGE_LISTENER`.
The Electron host uses per-WebContents CDP injection/evaluation and fulfills `loadHtml` at the
HTTP(S) document URL. Both hosts cap simultaneous pages at four and clean pending work on close.

Cancellation stops managed waits and closes the native resource; it is not a hard interruption guarantee for arbitrary JS/WASM or plugin callback code. No request interception, popup API, browser contexts, iframe automation or Playwright actionability layer is included.

## Validation

- **NekoriAPI:** `pnpm test` includes the [lifecycle tests](../packages/api/tests/webview-lifecycle.test.mjs)
  for callback-independent cleanup, late creation, cancellation, expired handles and missing backends.
- **nekori-plugins:** `npm run test:webview` runs the Chromium integration covering DOM/init order,
  async evaluation, WASM, navigation, visibility, errors, cancellation and LNReader adaptation.
- **Android:** verify `PluginWebViewRuntimeTest` on a real device. The Vietnamese `Template` source's
  four WebView chapters exercise delayed DOM, WASM, interactive show/hide and a configured HTTPS URL.

See [local consumer development](../README.md#local-consumer-development) to test local API edits.
