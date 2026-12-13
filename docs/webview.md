# Plugin WebView API

The virtual plugin module `@nekori/webview` exports `webview`. Its implementation, scripts, task lifecycle and LNReader adapter live in NekoriAPI. Hosts inject a `WebViewBackend` into `init({webview})`; source operations and results remain canonical V3.

```ts
import { webview } from '@nekori/webview';

const result = await webview.run(
  { signal: ctx.signal, timeout: 30_000 },
  async page => {
    await page.addInitScript('window.startedEarly = true;');
    await page.loadHtml('<p id="chapter">Example</p>', {
      baseURL: ctx.baseUrl + '/example',
    });
    await page.waitFor('return !!document.querySelector(args.selector);', {
      selector: '#chapter',
    });
    return page.evaluate(
      'await Promise.resolve(); return { html: document.body.innerHTML, early: window.startedEarly };',
    );
  },
);
```

## Eight APIs

- `webview.run(options, callback)`: one owned page, hidden initially; closes on callback completion, failure, timeout, source retirement or cancellation. Default overall timeout 30,000 ms, including creation and interaction; zero expires immediately. Optional `userAgent`, otherwise host default.
- `page.load(url, {headers?,waitUntil?})`: HTTP(S) GET navigation. Default `domcontentloaded`; also accepts `load`. Redirects are followed. HTTP error pages remain readable; network errors reject. Headers are navigation headers, not a promise of headers on every browser request.
- `page.loadHtml(html, {baseURL,waitUntil?})`: supplied HTML with an explicit HTTP(S) origin/base URL. Does not fetch that document URL. Subresources may use the network.
- `page.evaluate<T>(script, args?)`: script is a JavaScript async-function **body**, with `args` as JSON; supports `await` and `return`. Returns JSON only; absent return becomes null. DOM nodes, functions, BigInt, non-finite numbers, cycles and binary/native handles reject. Generic T provides author typing, not runtime shape validation.
- `page.waitFor(script,args?,{timeout?,interval?})`: waits for a truthy result; default timeout 30,000 ms and interval 100 ms, bounded by the enclosing run. Sequential evaluations, including Promise predicates. Retries after document navigation; script failures reject.
- `page.show()`: presents the same live page for interaction. User closing the UI cancels the task. Android requires a foreground Activity.
- `page.hide()`: hides that page while preserving its document. Does not call global WebView pauseTimers. Background execution remains subject to the OS/browser.
- `page.addInitScript(script,args?)`: synchronous JavaScript body, registered before navigation. Runs in registration order before site JavaScript, for subsequent top-level documents only. Does not wait for asynchronous work or undo prior script effects.

Scripts are strings: Hermes function.toString does not provide a portable way to serialize callbacks. No source-evaluation RPC, arbitrary native binding or host API is exposed to websites. Page evaluation is a separate browser capability.

## WASM and storage

Use browser `WebAssembly.instantiate` from evaluate and keep module/instance state inside that page. Convert results to JSON explicitly. CSP/CORS, WASM feature support and memory limits still apply; threads/WASI/native ABI are not supplied by this API. Cookies use the host browser session; plugin database storage is separate from website local/session storage. There is no promise of an isolated profile or network sandbox.

## LNReader

`@libs/fetch.fetchViaWebview(url,{waitForSelector?,timeoutMs?,settleMs?,userAgent?})` is injected privately by the same runtime, not reimplemented in Kotlin/Electron. It returns `{ok,url,html,title}`, where html is rendered DOM and ok indicates selector readiness. The target/final URL must share the plugin site's origin. Default timeout is 15,000 ms and settle delay 300 ms. A selector requires at least one matching element with nonempty text. A readiness timeout returns a snapshot with ok:false; ordinary HTTP errors reject when no selector was supplied. Challenge handling uses the same page primitives and bounded user interaction, not a guaranteed automatic solver.

## Host implementation and limits

Android uses AndroidX document-start and main-frame web messaging. Electron uses per-WebContents CDP injection/evaluation; loadHtml is fulfilled as a document at its real HTTP(S) URL rather than a data URL. Both reject results belonging to retired documents, clean pending operations on close and cap simultaneous pages at four.

Cancellation stops managed waits and closes the native resource; it is not a hard interruption guarantee for arbitrary JS/WASM or plugin callback code. No request interception, popup API, browser contexts, iframe automation or Playwright actionability layer is included.

## Validation

Core lifecycle tests cover callback-independent cleanup, late creation, user cancellation and expired handles. The Electron integration uses real Chromium through the actual runtime and exercises DOM/init ordering, Promise evaluation, WASM, real origins, CSP, redirects, show/hide, script/result failures, predicate timeouts, navigation, cancellation and the LNReader adapter. Android compilation does not establish phone behavior; execute the app's PluginWebViewRuntimeTest and Template's four WebView chapters on a real device.

## Uncommitted local development

Build this package, then in the Android checkout run `node js-runtime/use-local-api.mjs X:/src/NekoriAPI/packages/api` and build the APK. This copies a development snapshot into the installed package without changing Git pins or lockfiles. Reinstall dependencies to restore the release artifact. The Electron checkout uses `npm run dev:local-api` for this explicit local mode.
