# V3 plugin authoring guide

Write a V3 source as TypeScript, export `definePlugin(...)` as its default, then compile it to a
CommonJS JavaScript bundle for a Nekori host. A source retrieves and parses a site's data; the host
owns browsing UI, reader documents, persistence and operation scheduling. This guide covers authored
V3 sources. It does not require LNReader compatibility methods or host runtime implementation.

Use the SDK from the same API revision as your target host. The linked TypeScript declarations and
validators are authoritative when a host revision differs from this guide.

## Choose a task

| I need to… | Start here |
|---|---|
| Build my first source that fetches and parses HTML | [HTTP source walkthrough](http-source-example.md) |
| Decide which methods to implement | [Operation contract](#operation-contract) |
| Add Popular, Latest or a named shelf | [Homepage actions and search](#homepage-actions-and-search) |
| Preserve source identities and open external URLs | [Paths and URLs](#paths-and-urls) |
| Return work details and a chapter list | [Results and chapter pagination](#results-and-chapter-pagination) |
| Add filters, settings or autocomplete | [Inputs and settings](#inputs-and-settings) |
| Share a request budget across operations | [Request limits](#request-limits) |
| Handle HTTP failures or cancellation | [Errors and cancellation](#errors-and-cancellation) |
| React to committed changes | [Events](#events) |
| Use browser DOM, interaction or WASM | [Plugin WebView API](../webview.md) |
| Return video, images or reader scripts | [Chapters and media reference](../../packages/api/README.md#chapters-and-media) |
| Find why a bundle loads or behaves incorrectly | [Build and debugging checklist](#build-and-debugging-checklist) |

## Start with the public SDK

Import author functions and types from `@nekori/api/plugin`. This exports `definePlugin`, enums,
`PluginDefinition`, `Context`, input/result types, validators, error helpers and cancellation helpers.
The [export list](../../packages/api/src/sdk.ts) is the full surface. Root `@nekori/api` is primarily
for host initialization; RN entries are host bindings. Do not import implementation files through
package deep paths, instantiate a second SDK in your bundle or add legacy `@libs/*` methods to V3.

`definePlugin` takes a definition and a **required synchronous registration callback**:

```ts
declare function definePlugin(
  definition: PluginDefinition,
  register: (events: PluginEvents) => undefined,
): SourcePlugin
```

Register exactly one `NekoriEvents.HomepageAction` handler. This is required even if
`renderHomepage` returns `[]`. The callback must return nothing; use braces around registration
statements. It must not be `async`. Operations and individual event handlers may return promises.
Registration is sealed when the callback returns, so do not register from a timer or an operation.

Required definition fields are `apiVersion: 3`, `id`, `name`, `version`, `baseUrl`, `assets`,
`renderHomepage`, `details` and `chapter`. The homepage handler is registered separately.

| Manifest field | Authoring rule |
|---|---|
| `id` | Stable safe single-component source identity. Changing it creates a different source. |
| `name`, `version` | Nonblank strings. Use a version that your repository's update process can compare. |
| `baseUrl` | Credential-free HTTP(S) URL. It is an address, not a work/chapter identity. |
| `assets` | Required `{icon, customJS?, customCSS?}` output paths. Supply the actual files when packaging. Bare names expand to `src/<id>/<name>`; valid slash-containing paths remain as written. |
| `lang` | A `PluginLanguage` enum value; null/omitted allows host/build language resolution. Use an explicit value if no language directory is available. |
| `defaultContentType` | Optional `ContentType`; defaults to `Novel`. |
| `contentWarning` | Optional `ContentWarning`; defaults to `Unspecified`, not `Safe`. |
| `hostPermissions` | Optional HTTP(S) MV3-style patterns for managed capabilities; see [host support](#host-capabilities-and-boundaries). |
| `outputTarget` | Omit or use `OutputTarget.JavaScript`. The current developer source builder rejects reserved `Hermes`/`All` values. |
| `imageRequestInit` | Optional definition-level request defaults for images: method, string headers and string body. Prefer plain string headers for portability. |

`customJS` and `customCSS` are reader assets, separate from backend plugin code and backend WebViews.
Do not treat an asset path as an entry point, installed filename or remote asset URL. See
[manifest types](../../packages/api/src/sdk/manifest-types.ts),
[manifest validation](../../packages/api/src/schema/manifest.ts) and
[asset resolution](../../packages/api/src/schema/assets.ts).

## Operation contract

`Awaitable<T>` means `T | Promise<T>`. `Operation<T>` means `Readonly<T> & { readonly ctx: Context }`.
These are **author callbacks**, not `LoadedSource` host methods: a host supplies `ctx` internally.

| Definition callback | Input | Return |
|---|---|---|
| `renderHomepage` (required) | `ctx: Context` | `Awaitable<readonly HomepageEntry[]>` |
| `getFilters` | `ctx: Context` | `Awaitable<readonly FilterNode[]>` |
| `getSettings` | `ctx: SettingsDefinitionContext` | `Awaitable<readonly SettingNode[]>` |
| `resolveBaseUrl` | `{defaultUrl, settings, signal}` | `Awaitable<string>` |
| `search` | `{ctx, query, page, filters}` | `Awaitable<Page<Work>>` |
| `details` (required) | `{ctx, path}` | `Awaitable<Details>` |
| `getChapterPage` (required for Paged details) | `{ctx, path, page}` | `Awaitable<ChapterPage>` |
| `chapter` (required) | `{ctx, path, work}` | `Awaitable<ChapterResult>` |
| `resolveUrl` | `{ctx, path, kind: 'work' \| 'chapter'}` | `Awaitable<string>` |

`Context` supplies:

| Member | Meaning |
|---|---|
| `baseUrl: string` | Effective address resolved at load, pinned until a new generation/restart. |
| `settings: Values` | Immutable effective snapshot for this operation, not a live getter or writable preferences object. |
| `signal: AbortSignal` | Operation cancellation and timeout. |
| `fetch: typeof fetch` | Host request function with cancellation and this loaded source's request limits. |
| `storage: PluginStorage` | Synchronous JSON storage over hydrated state; the runtime handles commit/flush. |
| `core: CoreIdentity` | Host-provided version, RN/Hermes version and SDK fingerprint strings. |

`SettingsDefinitionContext` has `defaultBaseUrl`, `savedSettings`, `fetch`, `storage` and `signal`.
It has no `ctx.settings` or resolved `baseUrl`: `savedSettings` contains saved overrides before
schema defaults are applied. `resolveBaseUrl` receives effective settings and the manifest's
`defaultUrl`; return a valid HTTP(S) address. Address changes require a new load/restart.

Await requests and consume their response bodies before returning. Retained `ctx.fetch` and storage
functions expire when the operation closes. Do not launch detached background tasks with a captured
context. See [exact callback declarations](../../packages/api/src/sdk/plugin-types.ts) and
[context/storage declarations](../../packages/api/src/sdk/context-types.ts).

## Homepage actions and search

`renderHomepage(ctx)` declares ordered entries:

```ts
[
  { type: HomepageType.Popular },
  { type: HomepageType.Latest },
  { type: HomepageType.Custom, title: 'Staff picks', value: 'staff' },
]
```

The action handler registered with `events.handle(NekoriEvents.HomepageAction, handler)` receives
`{ctx, action, page, filters}` and returns `Page<Work>`. A Popular/Latest action is just `{type}`;
a Custom action is `{type: HomepageType.Custom, value}` without a title. Match `action.type` first,
then `action.value` for custom actions. Declare only actions you actually support. Entries/actions
must be unique, and runtime calls must target a currently declared action.

Implement `search` only if supported. A filter-only search has `query: ''`; a keyword search can
also include filters. The callback always receives a `filters` object. When a host omits search
filters, the source receives `{}` without resolving the schema. An explicit filter submission is
validated with defaults filled in. Homepage actions use available filter defaults; an unfiltered
action can proceed with `{}` when a dynamic filter request fails, but invalid schemas and
cancellation still reject. Handle an absent filter key intentionally, rather than casting it.

Both homepage actions and search return:

```ts
type Page<T> = {
  readonly items: readonly T[];
  readonly hasNextPage: boolean;
  readonly totalPages?: number;
};
```

All page numbers are independent, 1-based positive safe integers. Page 5 must work without calling
pages 1–4. `hasNextPage: false` ends pagination without a speculative request. Supply `totalPages`
only when exact and positive; it must agree with `hasNextPage === (page < totalPages)`. For an
empty result, use `items: []` and `hasNextPage: false`; omit an unknown/zero total. Do not guess
`hasNextPage` from a fixed page size when the site exposes an actual next link or exact total.

## Paths and URLs

`Path` is a string holding the site's opaque work/chapter identity. Return and forward it exactly.
It can be a relative path, absolute URL, double-slash string or source-specific identifier. Do not
trim slashes, decode escapes, remove fragments, concatenate volume labels or otherwise normalize
stored identities. Distinct source strings must remain distinct.

Convert an identity to a request URL only inside your source's request helper according to the
site's rules. For a site whose identities are ordinary URL references, `new URL(path, ctx.baseUrl)`
can construct a request URL; it must never replace `path` in returned source data. For an API using
IDs, pass the original string in an encoded query parameter or endpoint segment as appropriate.

`chapter({ctx,path,work})` receives the owning **raw work path**, not its title or a numeric host DB
ID. Use `work` when chapter routing needs the parent. For browser/share/copy actions,
`resolveUrl({ctx,path,kind})` returns an external URL string. The runtime's default V3 behavior is
literal `ctx.baseUrl + path`; implement `resolveUrl` when your identities need different handling.

## Results and chapter pagination

Return plain canonical data; do not return parser nodes, `Response` objects, functions or old
LNReader result shapes. The runtime validates results and projects supported fields recursively.
Use arrays for authors/genres/scanlators, preserving commas inside individual names.

| Result | Required data and useful optional fields |
|---|---|
| `Work` | `path`, `title`; optional `cover`, `contentType`. |
| `Details` | Work metadata plus `layout`, `chapters`; optional `summary`, `authors`, `artists`, `genres`, `alternativeNames`, `banner`, `status`, `ratingOutOfFive`. |
| `Chapter` row | `path`, `title`; optional `number`, `cover`, `coverAspectRatio`, `contentType`, `releasedAt` or `releaseLabel`, `scanlators`, volume `page`. |
| `ChapterPage` | `{chapters}` for exactly the requested source page. |

`statusLabel` is display-only and requires `WorkStatus.Unknown`. Ratings range from 0 to 5 and do
not guarantee host display/persistence. A `banner: null` explicitly clears earlier artwork.
`coverAspectRatio` requires a cover and a finite positive ratio; canonical output clamps to 0.5–2.
`releasedAt` uses the supported RFC3339 profile: an exact `.SSS` millisecond component and `Z` or a
known numeric offset, e.g. `2026-01-01T12:00:00.000Z`. Use `releaseLabel` for text such as “Yesterday”
when no instant is known; do not fabricate a timestamp. Do not return both date fields.

Return chapter lists oldest to newest:

| Layout | Contract |
|---|---|
| `ChapterLayout.Flat` | Complete `chapters`; omit `totalPages`. |
| `ChapterLayout.Volume` | Complete `chapters`; omit `totalPages`; at least one chapter has a nonblank `page` volume label. |
| `ChapterLayout.Paged` | `chapters` contains source page 1; include exact positive `totalPages`; implement `getChapterPage` for independently accessible pages. |

`Chapter.page` is a **volume label**, not a source page number. Do not return a map of page groups
or fetch every source page eagerly for Paged details. Failed chapter-page requests should throw,
allowing the host to retry, rather than becoming a successful cached empty list.

### Return chapter content and policy

A normal text result is `{state: ChapterState.Ready, html: '<p>…</p>'}`. All content types use HTML;
set `contentType` explicitly for mixed/image/video chapters. Effective type resolves in order:
response → chapter hint → work hint → manifest default → `Novel`.

`noCache` and `noPrefetch` are independent booleans, both defaulting to false. Put policy in these
fields, not in hidden HTML markers. If reader interaction is required, return a checkpoint:

```ts
{
  state: ChapterState.Checkpoint,
  message: 'Sign in on the source website to read this chapter.',
  noCache: true,
  noPrefetch: true,
}
```

A checkpoint needs a nonblank message and both restrictions. Optional HTML is preserved; otherwise
the runtime creates escaped message HTML. A Ready result must not include `message`. It needs
nonblank HTML or a nonblank document-start script producer. Android does not download checkpoints,
no-cache results or script-only producers as completed chapters.

For explicit document origins, document-start capability requirements, direct video directives,
reader player methods and download limits, use the [chapter/media reference](../../packages/api/README.md#chapters-and-media).
The full [result types](../../packages/api/src/sdk/content-types.ts) and
[result validators](../../packages/api/src/schema/content.ts) define accepted fields.

## Inputs and settings

`getFilters(ctx)` returns `readonly FilterNode[]`; `getSettings(ctx)` returns
`readonly SettingNode[]`. They may be dynamic/async. These are schemas; operation `filters` and
`ctx.settings` are effective **values**, not schema nodes or legacy `{type,value}` wrappers.
Keys are unique across every leaf in a schema, including nested groups. Defaults are required.

| `InputType` | Value/default | Other fields |
|---|---|---|
| `Text`, `Password` | `string` | Text supports `autocomplete?: boolean`. |
| `MultiText` | `readonly string[]` | `autocomplete?: boolean`. Individual entries may contain commas. |
| `Number`, `Range` | finite `number` | Optional `min`, `max`, `step`; use consistent bounds/defaults. |
| `DateTime` | `string` | Same strict RFC3339 profile as `releasedAt`, including `.SSS` and an explicit known zone. |
| `Switch` | `boolean` | Use this for a single on/off value. |
| `Picker`, `Radio` | `string` | `options: readonly {label,value}[]`; option values may be `''`. |
| `Checkbox` | `readonly string[]` | One choice group with `options`, not one boolean per option. |
| `XCheckbox` | `{include: readonly string[], exclude: readonly string[]}` | `options`; no duplicates or overlap between included/excluded values. |
| `Color` | `string` | `#RRGGBB`. |
| `Group` | No value/key | `label`, recursive `children`; layout only. |
| `Separator` | No value/key | `{type: InputType.Separator}`. |

All value fields require `key`, `label`, `type` and `defaultValue`. Group and Separator have no
persistence. Saved invalid overrides fall back to valid defaults without rewriting storage.
Valid `false`, `0`, empty strings and arrays must not be mistaken for an absent value.
`Values` is `Readonly<Record<string, InputValue>>`: TypeScript does not infer a literal union from
a dynamic remote schema, so narrow values before using them. See
[input types](../../packages/api/src/sdk/input-types.ts),
[schema validation](../../packages/api/src/schema/schema.ts) and
[value validation](../../packages/api/src/schema/values.ts).

### Settings lifetimes

Only setting value fields accept `persistence: SettingPersistence`. Do not emulate lifetimes by
moving settings into arbitrary plugin storage keys.

| Persistence | Author expectation |
|---|---|
| `Persistent` (default) | Overrides survive reloads and accepted updates. |
| `Session` | Writes require an active host workflow. Other workflows/background calls see their own overrides or defaults. Session end, unload or changed activation clears them. |
| `UntilUpdate` | Writes require a verified accepted artifact. Changed activation clears them; restart and same-artifact attachment preserve them. |

Setting value fields may declare `requiresRestart: true` so hosts can show restart/reload guidance.
Omitted or `false` means no restart guidance. The flag does not defer writes or change observers;
use it for load-time configuration such as the base URL or rate-limit factory. It is invalid on
filters, Group/Separator nodes, or Session settings whose values would be lost on unload/restart.
Persistent and UntilUpdate overrides survive restart. Use `step: 1` with an integer `min` (or no
`min`) for integer-only Number/Range values; numeric display formatting belongs to the host.

The host owns settings UI, writes, workflow tokens and accepted artifacts. A minimal custom host
may not implement the workflow needed to edit Session/UntilUpdate fields. `ctx.settings` contains
the host-selected effective view; it is not an API for writing settings. The
[host settings reference](../../packages/api/README.md#activation-and-settings) covers activation,
export, restore, reset and private preference handling.

When the host calls `host.settingsReset`, V3 removes saved overrides, including keys currently
omitted by `getSettings`. The next call resolves the current defaults. Only the selected workflow's
session settings are cleared. Plugin storage stays intact. A `SettingChange` for a reset has
`cause === ChangeCause.Host` and `newValue.present === false`. Read the effective value from
`ctx.settings` if the field is still declared. Keep `requiresRestart` on load-time settings.

`PluginStorage` is separate source JSON state: `get(key)`, `set(key,value,expires?)`, `delete(key)`,
`getAllKeys()`, `clearAll()`. `get(key,true)` returns `{created, expires?, value}` with Date metadata.
Expiry is an **absolute** timestamp or Date, not a TTL. Top-level null/undefined deletes a key.
Storage failures may reject the enclosing operation during finalization. Avoid large/unbounded
caches, and do not assume stored website cookies/localStorage are the same store.

### Autocomplete

Set `autocomplete: true` on a Text or MultiText field, then register
`events.handle(NekoriEvents.InputAutocomplete, handler)`. The handler receives
`{ctx, kind?, key, query, values}` and returns `readonly {label: string, value: string}[]`.
Runtime requests distinguish `kind: 'filter' | 'setting'`; use the kind if both schemas reuse a key.
`values` contains current draft values, including dependent fields. Settings drafts are not
persisted just because suggestions were requested. Return suggestions rather than writing state.
There is no V3 `FilterAutocomplete`/`filter.input` event.

## Request limits

Use definition-level `rateLimits` to control request starts through `ctx.fetch`. Rules are shared
across operations and sessions of one loaded source. Each has its own FIFO queue and rolling
permit budget. The first matching rule wins, and unmatched requests go straight to the host.

This example gives page requests a shared budget of four permits per second. Heavy pages cost
four permits and other pages cost one.

```ts
rateLimits: [
  {
    permits: 4, periodMs: 1000, intervalMs: 100,
    match: url => {
      if (url.hostname !== 'api.example.org') return 0
      return url.pathname.startsWith('/heavy-pages/') ? 4 : 1
    },
  },
],
```

`match` synchronously returns a number. `0` continues to the next rule. A safe integer from 1
through the rule's `permits` selects it at that permit cost. Omitting `match` selects the rule at
a cost of one permit. A thrown error or any other result, including a boolean, rejects the request
before dispatch. Numeric matching requires a host with the updated weighted-limit runtime.

`permits` is a positive safe integer. `periodMs` defaults to 1000 and must be positive.
Each request start spends its cost until its rolling window expires. FIFO order means a heavy
request can block lighter requests behind it. `intervalMs` defaults to zero and sets minimum
spacing once per request start, regardless of cost. Durations are integer milliseconds no greater
than 2,147,483,647. Response completion order is unrestricted.

For a settings-dependent policy, use the synchronous factory form.

```ts
rateLimits({ settings, baseUrl }) {
  if (settings.slow !== true) return [];
  const origin = new URL(baseUrl).origin;
  return [{ permits: 1, periodMs: 2000, match: url => url.origin === origin ? 1 : 0 }];
},
```

Declare `slow` as a persistent Switch setting with `requiresRestart: true`. The factory runs
once on production load after initial settings and base URL resolution. Static limits cover initial
`getSettings` requests; factory limits cannot apply until those settings resolve. Inspection skips
the factory. Editing settings or reattaching the same loaded artifact does not reset rules/counters.
Unloading then loading, replacing the source or restarting creates fresh queues.

Queued requests follow both the operation signal and any request signal; cancellation before start
spends no permits. Queue waiting counts against the operation timeout. Treat bodies as handed off at
`ctx.fetch`: make a fresh body per request and do not mutate binary/multipart buffers afterward.
The rules match the original URL before forwarding/redirects; they do not limit global fetch,
legacy helpers, WebViews, cover loading or reader media. They are runtime-local and not exported
to catalogs or metadata. See [rule types](../../packages/api/src/sdk/plugin-types.ts) and the
[package request-limit reference](../../packages/api/README.md#limit-requests-made-with-ctxfetch).

## Errors and cancellation

`fetch` does not reject merely because HTTP status is 404 or 429. Call `checkResponse(response)`
before parsing. It returns a successful response or throws a classified plugin error. Use
`{notFoundCode: PluginError.ChapterNotFound}` / `NovelNotFound` when appropriate.
`{search: true}` allows a 404 through for a site where it means no search results; explicitly
return an empty page afterward instead of parsing an error document as normal HTML.

`assertNoChallenge(html, requestedUrl?, responseUrl?, message?)` detects known challenge HTML
heuristically; it is not a browser challenge solver. `createPluginError(PluginError.EmptyContent)`
is useful when required selectors are missing. `isPluginError(error)` identifies SDK-classified
errors. Use the [error helper signatures](../../packages/api/src/sdk/plugin-error.ts) rather than
inventing numeric SDK codes. Preserve failures: do not turn authentication errors, cancellation,
bad markup or transport failures into successful empty chapters/pages.

Use `ctx.fetch`, pass `ctx.signal` to external managed work such as `webview.run`, and await it.
`delay(ms, ctx.signal)` is a cancellable host-task delay; `yieldToHost(ctx.signal)` cooperatively
yields during lengthy loops. Arbitrary synchronous JavaScript is not forcibly interrupted. If you
catch to add context or retry, rethrow cancellation and stop work when the signal is aborted.
`OperationCancelledError` classifies `CancelReason.Cancelled`, `Timeout` or `ScopeClosed`; a
request's own signal may also reject with its host's abort error. Avoid blanket catch-and-retry.

## Events

Use `.handle` for requests that must return data, `.on` for broadcasts. Both are typed by
[the event maps](../../packages/api/src/sdk/plugin-types.ts).

| Event enum | Registration | Payload / result |
|---|---|---|
| `HomepageAction` | `.handle` exactly once | `{ctx,action,page,filters}` → `Page<Work>`. |
| `InputAutocomplete` | `.handle` at most once | `{ctx,kind?,key,query,values}` → `readonly Option[]`. Required when any schema enables autocomplete. |
| `Ready` | `.on` | `{ctx}` after production publication. |
| `SettingChange` | `.on` | `{ctx,key,oldValue,newValue,cause}` after acknowledged change. |
| `StorageChange` | `.on` | Same shape with JSON storage values. |

Change values use `{present:false}` or `{present:true,value}`; test `present` before reading
`value`. `cause` is a `ChangeCause` enum (User, Plugin, Host, Expired, SessionEnd or PluginUpdate).
Broadcast delivery is asynchronous and bounded. An observer failure is reported by the host and
does not undo an acknowledged change. Avoid observer loops that write the same field repeatedly.
Do not depend on observers as a synchronous part of the original request's result.

## Host capabilities and boundaries

Backend V3 plugin execution has no browser DOM. Cheerio parses HTML without executing site
JavaScript; its `load` export is supplied by the Android and Electron developer module maps. A
custom portable host must explicitly supply modules such as `cheerio`; importing a dependency
does not install it into the host runtime. Unknown runtime modules warn and return `undefined`.

Use [`@nekori/webview`](../webview.md) when actual browser APIs or user interaction are necessary.
It is a virtual module, not an npm dependency or reader window. A host without a WebView backend
resolves it but `run` rejects with `WEBVIEW_UNAVAILABLE`. Await its scoped `run` and pass the signal.
Reader HTML, plugin WebView pages and general browsing are separate environments.

`hostPermissions` does not enable general networking, create a sandbox or throttle requests.
Managed cookie/origin checks are optional host behavior and are off by default. Even omission/[]
retains valid declared and active resolved base origins for managed checks. An explicit chapter
`origin` still needs authorization; declaring it grants nothing. Document-start result scripts
require host `capabilities.documentStartJavaScript: true`; do not assume every host supports them.
See [permissions/document storage](../../packages/api/README.md#permissions-and-document-storage).

Do not assume Node filesystem/process APIs, browser globals or platform-native packages are
available inside a source just because its build uses Node. Use only modules your target host
actually supplies, or bundle portable helpers while keeping the SDK external.

## Build and debugging checklist

1. Type-check against your target `@nekori/api/plugin` declarations with strict TypeScript. Keep
   explicit result/helper types where parsing otherwise widens enums or hides missing fields.
2. Compile/bundle as CommonJS with a default export. Leave `@nekori/api/plugin` external; a bundled
   second SDK instance loses the runtime's registration registry. Leave virtual modules such as
   `@nekori/webview` external. The developer repository currently uses `packages: 'external'`.
3. Package the declared icon and any reader JS/CSS assets; verify output paths and actual files.
   The SDK does not download assets or compile TypeScript when the host loads a bundle.
4. Test the compiled bundle through the real V3 runtime, not only direct callbacks. Verify Popular,
   Latest/custom actions, search with/without filters, an independently requested later browse page,
   details, chapter page 2+, chapter HTML/policy and URL resolution for raw paths.
5. Exercise HTTP 404/429, missing selectors, challenge HTML, empty legitimate results, timeouts,
   cancellation while queued and in-flight, and cancellation during response-body reads. Ensure
   errors remain errors and no tasks keep using an expired context.
6. Check settings defaults and invalid saved values, explicit false/zero/empty values, autocomplete
   drafts, and any Session/UntilUpdate behavior in a host that implements the relevant workflows.
   Reload to test base URL and dynamic request-limit changes.
7. Validate results with the SDK's exported validators in parser-focused tests. Check actual response
   examples from your source; a TypeScript assertion cannot validate remote JSON or DOM structure.
8. Test in the Electron developer host and then the intended Android host. Runtime/package tests
   alone do not establish WebView, cookie, networking, media/download or device behavior.

| Symptom | Inspect first |
|---|---|
| Registration/handler missing despite calling `definePlugin` | Duplicate bundled SDK, wrong default export, async registration, missing HomepageAction handler. |
| Works directly but fails after runtime load | Canonical validation, plain-data result shapes, language/manifest/assets, actual compiled artifact. |
| Page 2 repeats or depends on page 1 | Request page encoding and hidden continuation state. |
| Empty chapter unexpectedly “succeeds” | HTTP status checks, challenge detection, required selectors and error swallowing. |
| Setting edit does not change address/rate | Load-time base URL/factory policy; reload/restart is required. |
| Input values disappear or defaults fail | Duplicate keys, wrong default/value type, invalid options, false/zero handled as absent. |
| Retained fetch/storage rejects | Work outlived the operation; await all managed work before returning. |
| Works in Electron but fails in Android | Host module surface, native/WebView capabilities, platform networking/cookies and build revision. |

For API workspace validation use [development commands](../../README.md#development).
[The compiled fixture test](../../packages/api/tests/public-sdk-backend-fixture.test.mjs) demonstrates
loading a default-exported CommonJS source; its [fixture](../../packages/api/tests/fixtures/backend-v3-source.ts)
is a contract stress case with deliberately opaque identities, not a website scraping tutorial.

## References

- [HTTP/parser source walkthrough](http-source-example.md)
- [Package contract and host reference](../../packages/api/README.md)
- [Plugin WebView guide and platform validation](../webview.md)
- [Public author exports](../../packages/api/src/sdk.ts), [operation/event types](../../packages/api/src/sdk/plugin-types.ts), [enums](../../packages/api/src/sdk/enums.ts)
- [Manifest](../../packages/api/src/sdk/manifest-types.ts), [inputs](../../packages/api/src/sdk/input-types.ts), [contexts/storage](../../packages/api/src/sdk/context-types.ts), [results](../../packages/api/src/sdk/content-types.ts)
- [Registration validation](../../packages/api/src/sdk/registration.ts), [content validation](../../packages/api/src/schema/content.ts), [input schema validation](../../packages/api/src/schema/schema.ts), [errors](../../packages/api/src/sdk/plugin-error.ts)
