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

- `webview.run(options, callback)`: one owned page, hidden initially; closes on callback completion, failure, timeout, source retirement or cancellation. Default overall timeout 30,000 ms, including creation and interaction; zero expires immediately. Optional `userAgent`, otherwise host default.
- `page.load(url, {headers?,waitUntil?})`: HTTP(S) GET navigation. Default `domcontentloaded`; also accepts `load`. Redirects are followed. HTTP error pages remain readable; network errors reject. Headers are navigation headers, not a promise of headers on every browser request.
- `page.loadHtml(html, {baseURL,waitUntil?})`: supplied HTML with an explicit HTTP(S) origin/base URL. Does not fetch that document URL. Subresources may use the network.
- `page.evaluate<T>(script, args?)`: script is a JavaScript async-function **body**, with `args` as JSON; supports `await` and `return`. Returns JSON only; absent return becomes null. DOM nodes, functions, BigInt, non-finite numbers, cycles and binary/native handles reject. Generic T provides author typing, not runtime shape validation.
- `page.waitFor(script,args?,{timeout?,interval?})`: waits for a truthy result; default timeout 30,000 ms and interval 100 ms, bounded by the enclosing run. Sequential evaluations, including Promise predicates. Retries after document navigation; script failures reject.
- `page.show()`: requests interaction with the same live page and resolves when it is presented. Android requires a foreground Activity; its Browser offers the user an **Open** action without navigating automatically. A pending request still uses the enclosing `run` timeout. Closing the plugin tab cancels the task; leaving Browser only detaches its presentation.
- `page.hide()`: hides that page while preserving its document. Does not call global WebView pauseTimers. Background execution remains subject to the OS/browser.
- `page.addInitScript(script,args?)`: synchronous JavaScript body, registered before navigation. Runs in registration order before site JavaScript, for subsequent top-level documents only. Does not wait for asynchronous work or undo prior script effects.

Scripts are strings: Hermes `Function.prototype.toString` does not portably serialize callbacks.
Pass JSON data through `args` (omitted means `null`); page code cannot capture plugin variables.
Timeouts and intervals are finite milliseconds from 0 to 2,147,483,647; the polling interval must
be greater than zero. Await navigation before evaluating. A page handle expires when `run` ends.

Both `load` and `loadHtml` require credential-free HTTP(S) URLs. A V3 session can navigate
between sites. The former `allowedOrigin` option is ignored by existing bundles that still pass it.
Keep secrets out of document-start scripts, which also run after navigation. A host opting in to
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

Hidden reads run one at a time. With a selector, `ok` means a match has nonblank text, even
on HTTP error pages. Selector expiry can return `ok: false` if the overall deadline has not elapsed.
Without a selector, HTTP errors reject except for challenge pages with status 403, 429 or 503.

Verification uses a separate visible page. It can navigate between origins and must finish on
the original origin with a fully loaded page clear of challenge indicators. Concurrent requests
for the same origin share one prompt. Cancellation, timeout or lack of a foreground Activity
returns the original DOM result unchanged. Success triggers one hidden retry. A failed check
or a retry that still shows a challenge suppresses prompts for that origin for five minutes.
The verification budget is five minutes, subject to the enclosing host operation's deadline.
Verification waits for `show()` to finish before inspecting the page, including when the
challenge resolves while the user has not opened it. Delayed presentation therefore consumes
the existing budgets; it does not restart or extend them.

## Host implementation and limits

Inject `init({ webview: backend })` using the [WebViewBackend type](../packages/api/src/webview/types.ts)
from `@nekori/api`. Without a backend the module still resolves but `run` rejects with
`WEBVIEW_UNAVAILABLE`. NekoriAPI owns [task cleanup](../packages/api/src/webview/api.ts),
[page commands](../packages/api/src/webview/page.ts) and [browser scripts](../packages/api/src/webview/scripts.ts).

- `open(id, {pluginId,pluginName,interactive,bootstrap,userAgent?,navigationOrigin?})` creates a hidden page.
  Identity comes from the loaded runtime owner and its canonical source-name snapshot, never
  the page title or author-supplied run options. `interactive` is true for authored sessions
  and LNReader verification, false only for internal LNReader DOM reads. Internal reads still
  consume a live-page slot but must not become interactive tabs. Install the bootstrap
  before site scripts. Only the hidden LNReader read supplies a navigation origin. Scope its
  main-frame navigation, scripts and messages to that site. V3 sessions and interactive checks
  omit this field.
- `command(id, command)` handles navigation, evaluation, init scripts and visibility. `waitFor` is
  implemented in shared code. Return serialized evaluation results with matching request IDs;
  reject results from a retired document. `load` can report a serialized `{status}`.
  `show` may wait for the user to open the page and must resolve only once it is visible;
  repeated pending requests for the same page share that decision. `hide` withdraws a pending
  request (rejecting its `show`) and detaches interaction while keeping the page alive.
- `onClosed` optionally reports native closure and returns an unsubscribe function. Make `close(id)`
  safe to repeat, including when timeout or cancellation races native page creation.

Android's `PluginWebViewBackend` requires AndroidX `DOCUMENT_START_SCRIPT` and `WEB_MESSAGE_LISTENER`.
The Electron host uses per-WebContents CDP injection/evaluation and fulfills `loadHtml` at the
HTTP(S) document URL. Android's configurable simultaneous-page limit defaults to four; Electron
caps pages at four. Both hosts clean pending work on close. A `loadHtml` base URL identifies
the supplied document's origin; it does not establish that the URL was fetched.

Cancellation stops managed waits and closes the native resource; it is not a hard interruption guarantee for arbitrary JS/WASM or plugin callback code. No request interception, popup API, browser contexts, iframe automation or Playwright actionability layer is included.

## Validation

- **NekoriAPI:** `pnpm test` includes the [lifecycle tests](../packages/api/tests/webview-lifecycle.test.mjs)
  for callback-independent cleanup, late creation, cancellation, expired handles and missing backends.
- **nekori-plugins:** `npm run test:webview` runs the Chromium integration covering DOM/init order,
  async evaluation, WASM, navigation, visibility, errors, cancellation and LNReader adaptation.
- **Android:** verify `PluginWebViewRuntimeTest` on a real device. The Vietnamese `Template` source's
  five WebView chapters cover delayed DOM, WASM, a two-step show/hide session, a configured HTTPS
  URL and opening a hidden session manually from the plugin tab list. Repeat chapter 3 or 5 and
  close its plugin tab to verify cancellation. Leaving Browser alone keeps a live run available.

See [local consumer development](../README.md#local-consumer-development) to test local API edits.
