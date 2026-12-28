# @nekori/api

Canonical V3 source runtime and author SDK. LNReader and Nekori v1/v2 bundles are converted
privately during load; every host-facing source and response uses the V3 contract.
The [workspace](../../README.md) owns the lockfile, development tools and RN dependency patches.

This page documents the contract, not an acceptance report. Consumers must verify their exact
Git artifact and host integration separately; it provides no sandbox, native or device guarantee.

## Public imports

| Import | Surface |
|---|---|
| `@nekori/api` | Portable `init`, `NEKORI_API_VERSION`, canonical handle/metadata and WebView backend types, catalog/cache normalizers and thumbnail helper |
| `@nekori/api/plugin` | Portable author SDK, schemas, validators, WebView author types and operation scopes |
| `@nekori/api/react-native` | RN module/storage factories and runtime identity |
| `@nekori/api/react-native/storage` | RN storage factory and binding types |

These are the complete public package entries. Legacy/runtime/helper deep-import subpaths and
native-DTO aliases are not supported. Only legacy bundles can use `@libs/*` through the
private CommonJS resolver. Authored V3 sources use `ctx.fetch`, `ctx.storage` and the
[plugin WebView](../../docs/webview.md). Missing optional modules warn and return
`undefined`. The runtime executes the bundle as JavaScript. Only load code the host trusts.

## Author a V3 plugin

Start with the [V3 plugin authoring guide](../../docs/v3/README.md) for a complete typed HTTP/parser
example, task navigation, operation signatures, settings, events and a debugging checklist.

Export the result of `definePlugin` as the default. This example uses one homepage action and
one work. Supply any declared icon when packaging the source.

```ts
import {
  ChapterLayout, ChapterState, definePlugin, HomepageType, NekoriEvents, PluginLanguage,
} from '@nekori/api/plugin';

export default definePlugin({
  apiVersion: 3,
  id: 'example',
  name: 'Example',
  version: '1.0.0',
  baseUrl: 'https://example.org',
  lang: PluginLanguage.English,
  assets: { icon: 'icon.png' },
  renderHomepage: () => [{ type: HomepageType.Popular }],
  details: ({ path }) => ({
    path, title: 'Example work', layout: ChapterLayout.Flat,
    chapters: [{ path: '/chapter/1', title: 'Opening' }],
  }),
  chapter: () => ({ state: ChapterState.Ready, html: '<p>Opening paragraph.</p>' }),
}, events => {
  events.handle(NekoriEvents.HomepageAction, () => ({
    items: [{ path: '/work/1', title: 'Example work' }], hasNextPage: false,
  }));
});
```

- Compile to CommonJS with `@nekori/api/plugin` **external**. Bundling another SDK instance
  separates registration from the runtime's registry. `nekori-plugins` uses esbuild with
  `packages: 'external'` and checks for this exact import. Omit `outputTarget` or use
  `OutputTarget.JavaScript`. The SDK reserves `hermes` and `all` but the source builder rejects them.
- Use a safe single-component `id`, nonblank `name` and `version`, and a credential-free HTTP(S)
  `baseUrl`. `assets` optionally declares output names: `icon`, `customJS` and `customCSS` are
  optional reader assets. `resolveAssetOutputPath` expands bare names to `src/<id>/<name>` and
  preserves valid slash-containing paths. The build host checks actual file containment.
- `defaultContentType` defaults to `novel`; `contentWarning` defaults to `Unspecified` (0), not
  `Safe` (1). `lang` may be null or omitted for host resolution. `hostPermissions` is optional.
- Registration must be synchronous and return nothing. Register exactly one `HomepageAction`
  request handler even for an empty homepage. Individual handlers may be async. Use `.handle`
  for requests and `.on` for [broadcasts](#activation-and-settings).

See the [SDK contracts](src/sdk/plugin-types.ts) and [full fixture](tests/fixtures/backend-v3-source.ts)
for custom actions, search, inputs, page handling and URL resolution.

### Limit requests made with ctx.fetch

Put `rateLimits` in the plugin definition alongside `getSettings`. Omit it or use `[]` for
unlimited requests. Put the most specific URL rules first. This example shares a budget of
four permits per second across page requests. A heavy page costs four permits and other
pages cost one, with at least 100 ms between request starts.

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
through the rule's `permits` selects it at that permit cost. An omitted `match` selects the rule
at a cost of one permit. A thrown error or any other result, including a boolean, rejects the
request before dispatch. Numeric matching requires a host with the updated weighted-limit runtime.

The first matching rule wins. Unmatched requests go straight to the host. Each rule has its
own FIFO queue and rolling permit budget shared by all operations and sessions of the loaded
source, including requests to different hosts matching that rule. Each start spends its cost
until its rolling window expires. A heavy request at the front can block lighter requests behind
it. Responses can finish in any order. `intervalMs` applies once per request start, regardless
of its permit cost.

Use a positive safe integer for `permits`. Durations are integer milliseconds up to
2,147,483,647. `periodMs` defaults to 1000 and must be positive. `intervalMs` defaults to zero.

For a user-selectable policy, declare a persistent setting with `requiresRestart: true`.
The following example assumes a switch named `slow`.

```ts
rateLimits({ settings, baseUrl }) {
  if (!settings.slow) return [];
  const origin = new URL(baseUrl).origin;
  return [{ permits: 1, periodMs: 2000, match: url => url.origin === origin ? 1 : 0 }];
},
```

The synchronous factory runs once on production load with the initial effective settings
and resolved base URL. Static rules also cover the initial `getSettings` fetches. A factory
needs those settings first, so its limits start after that initial call. Inspection skips
the factory. Editing settings or reattaching the same loaded artifact leaves active rules
and counters intact. A fresh load after unloading, replacement or restart creates new queues.

The operation signal and request signal cancel queued work without spending permits.
Waiting counts toward the operation timeout. Treat a request body as handed off when
calling `ctx.fetch`. In particular, React Native can retain a reference to multipart data
and binary buffers, so create a fresh body for each request instead of mutating it.
Rules apply to the URL given to `ctx.fetch`
before host forwarding and redirects. They do not control global fetch, legacy helpers,
WebViews, cover loaders or reader media. Rules stay local to the runtime and are omitted
from catalogs, installed metadata and RPC responses.

## Initialize a host

```ts
import init from '@nekori/api';

const runtime = init();
const source = await runtime.load('example', commonJsBundle, 'example', true, {
  language: 'English',
});
try {
  const details = await source.details({ path: '/work/1' });
  const chapter = await source.chapter({ path: '/chapter/1', work: details.path });
} finally {
  await runtime.remove('example');
}
```

Here `commonJsBundle` is the compiled source text. `load(id, code, runtimeKey = id, validateId = true,
options = {}, callOptions = {})` evaluates `module.exports.default`. It does not read files,
compile TypeScript or fetch a catalog. Use `init({ v3Only: true })` to reject legacy exports before
adaptation (the bundle still runs). Use `callOptions.signal` for load cancellation.
`options.language` supplies an exact catalog language label; `languageDirectory` supports authored
V3 automatic language resolution by case-insensitive enum name. An explicit authored language
takes precedence over both. `options.artifactId` attaches an [accepted artifact](#activation-and-settings).

`load` and `get(runtimeKey)` return the same frozen `LoadedSource` handle:

- `metadata`: deeply frozen initial `RuntimeMetadata` snapshot.
- `homepage()`, `homepageAction({action,page,filters?})`, `search({query,page,filters?})`.
- `details({path})`, `getChapterPage({path,page})`, `chapter({path,work})`.
- `filters()`, `settings()`, `settingSet({storageKey,value})`,
  `filterSuggestions({kind?:'filter'|'setting',filterKey,query,values?})`.
- `resolveUrl({path,kind:'work'|'chapter'})` returning `{url}`.

### Homepage, search and inputs

`renderHomepage(ctx)` returns ordered, unique `popular`, `latest` or `custom` entries. Custom
entries carry `{type,title,value}`; submit `{type,value}` as the action. Only currently declared
actions can run. Check for an empty array: the SDK and runtime allow it even though the current
[LoadedSource declaration](src/runtime/loaded-source.ts) says `NonEmpty`. Browse and search
return `{items,hasNextPage,totalPages?}`. Pages are independently accessible positive safe
integers starting at 1. If an exact total is supplied, `hasNextPage` must equal `page < totalPages`.

Use `search({query: '', page, filters})` for filter-only submissions. Keyword searches may
include the same filters. When filters are omitted, the authored search receives `{}` and does
not resolve the filter schema. Explicit submissions receive validated values with defaults filled
in. Homepage actions use filter defaults when available. An unfiltered V3 homepage action can
continue with `{}` if a dynamic filter endpoint fails; invalid schemas and cancellation still
reject. Legacy filter-only searches with values map to `popularNovels`; keyword search still
calls `searchNovels(query, page)` without filters.

`getFilters(ctx)` and `getSettings({defaultBaseUrl,savedSettings,fetch,storage,signal})` define
schemas. `savedSettings` contains overrides before defaults. Each leaf key must be unique within
its schema, including nested groups. Host `filters()` and `settings()` return `{definitions,values}`.
Invalid saved overrides fall back to defaults without rewriting storage. Explicit submissions
preserve valid `false`, `0` and empty values.

**Input autocomplete.** Text and MultiText fields in both filters and settings opt in with
`autocomplete: true`. Register `events.handle(NekoriEvents.InputAutocomplete, handler)`; the
request event is `input.autocomplete`. Its payload carries `kind: 'filter' | 'setting'`, `key`,
`query`, `values` and `ctx`; return `{label,value}[]`. Settings suggestions receive the current
draft values without persisting them. Host `filterSuggestions` returns `{suggestions}` and maps
`filterKey` to the event's `key`. An omitted host `kind` defaults to `'filter'`.
Authored V3 plugins must use this name; the previous `FilterAutocomplete` / `filter.input`
event is removed. Legacy `getFilterSuggestions` remains handled privately by the adapter.

**Checkbox option groups.** Render each `InputType.Checkbox` or `InputType.XCheckbox` filter as
one expandable group of choices under its label, not as unrelated fields. A checkbox group
stores one array of option values; an excludable group stores one `{include, exclude}` pair
of arrays. Use the same controls for legacy `Checkbox` and `XCheckbox` after adaptation.
Searching within a long group or collapsing it must not clear hidden choices. `InputType.Group`
instead groups multiple fields for layout: it has `children` but no key or value of its own.

### Runtime metadata

Handles keep runtime keys private. A handle becomes unusable after removal or replacement.
`metadata` records the initial snapshot; `runtime.call('plugin.metadata', {id})` returns a fresh
snapshot. V3 resolves `resolveBaseUrl({defaultUrl,settings,signal})` once at production load and
pins the result across operations, including after settings changes. A new generation or restart
can pick up a new address. There is no public raw plugin, evaluator, legacy DTO alias or direct
plugin-storage RPC. Bound operations use the same validation/projection and storage finalization
as typed calls; unsupported optional operations reject rather than exposing a legacy method.

`RuntimeMetadata` contains only `apiVersion:3`, optional `isLNReader`, `id`, `name`, `version`, optional `lang`, `baseUrl`,
`defaultContentType`, `contentWarning`, `imageRequestInit`, optional `hostPermissions` and optional
source `assets`. Permissions preserve only declared patterns, including an explicit empty list.
`assets`, when present, is `{icon?,customJS?,customCSS?}` with source output paths, not download URLs.
`imageRequestInit` contains optional string `method`/`body` and string-valued `headers`. The snapshot
is detached and deeply frozen, including asset and request/header objects; it never retains a raw
Headers object, non-string header graph or receiver reference.
Author-local `Headers` and fetch-binding `FormData` support is separate; it does not make either
object part of canonical metadata or widen its readonly host type.

Every fresh load reports `isLNReader`: `true` for a legacy bundle evaluated as LNReader, `false` for
legacy Nekori and authored V3 bundles. A cached record without the field means **unknown**, not
`false`. This runtime classification is not proof that a plugin or backup will work in LNReader.

Runtime metadata is not an authored `Manifest`: historical version/language labels and non-HTTP
legacy base URLs remain source data. Normalization does not fabricate missing permissions/assets
or make legacy data pass strict author validation. `site`, `contentType`, `minApiVersion`,
`isNekoriPlugin`, `origin`, `sourceApiVersion` and `webStorageUtilized` are not metadata fields.
Every outgoing object is constructed from canonical fields, recursively including work/page/details,
chapter content, homepage, schemas and options. Validation alone, or spreading raw objects and
deleting known legacy keys, is insufficient. Raw paths stay byte-for-byte source identities.

## Chapters and media

Use the [content types](src/sdk/content-types.ts) for all sources. Preserve `path` exactly,
including double slashes, escapes and fragments. Pass the raw owning work path as `work` in
`chapter({path,work})`. For external links, implement `resolveUrl({ctx,path,kind})` if literal
`ctx.baseUrl + path` does not produce the right address. Return a string; the host receives `{url}`.

Work rows have `path`, `title`, optional `cover` and `contentType`. Details can add `summary`,
`alternativeNames`, `authors`, `artists`, `genres` (the last four are arrays), `ratingOutOfFive`
(0–5) and `status`. A display-only `statusLabel` requires `WorkStatus.Unknown`. A `banner` URL
sets work artwork; `null` explicitly clears it. These fields do not guarantee native rendering.

| Details `layout` | What to return in `chapters`, oldest first |
|---|---|
| `flat` | Complete list, no `totalPages`. |
| `volume` | Complete list, no `totalPages`. Use `chapter.page` for volume labels; at least one must be nonblank. |
| `paged` | Source page 1 and a positive safe integer `totalPages`. Implement `getChapterPage({ctx,path,page})` returning `{chapters}` directly for any requested page. |

Chapter rows require `path` and `title`. Optional fields include `number`, `scanlators` (array),
`contentType`, `cover` and `coverAspectRatio` (width / height). An explicit ratio requires a cover
and a finite positive number. Canonical output clamps it to 0.5–2; omission leaves it absent.
`normalizeThumbnailAspectRatio()` defaults to 1 and is exported by both the root and SDK.
Use either `releasedAt` (e.g. `2026-01-01T12:00:00.000Z`, exact milliseconds with `Z` or a known
numeric offset) or a nonblank display-only `releaseLabel`. Neither is required.

### Chapter result

- `ChapterState.Ready`: provide nonblank `html` or a nonblank `injectDocumentStartJavaScript`
  producer. Omit `message`. `noCache` and `noPrefetch` are independent and default to false.
- `ChapterState.Checkpoint`: provide a nonblank `message`, `noCache: true` and `noPrefetch: true`.
  Optional HTML is preserved; when omitted the runtime wraps escaped message text in a paragraph.
  Android rejects downloads of checkpoints, no-cache chapters and script-only producers.
- Optional `origin` must be an exact canonical HTTP(S) origin such as `https://example.org`
  (no trailing slash). Null or absent uses the default and is omitted from output. Android keeps
  the resolved document base for the same origin; a different authorized origin uses its root.
  Use absolute resource URLs there. An origin declaration does not confer permission.
- Supplying `injectDocumentStartJavaScript` requires `capabilities.documentStartJavaScript: true`.
  Android and the Electron preview host opt in. It runs on fresh reader documents, not on chapter
  append. It is separate from a reader `customJS` asset and from plugin `page.addInitScript`.

The effective `contentType` is the first available of response, chapter hint, work hint, manifest
default and `novel`. For exact raw identities the runtime remembers hints in memory, bounded to
eight work/context entries. Android can pass `contentHints: {chapterContentType?,workContentType?}`
in `plugin.chapter`. Supplying even `{}` bypasses remembered hints. The author receives only
`{ctx,path,work}`. Return an explicit response type when the chapter depends on it.

### HTML and video

`novel`, `image`, `mixed` and `video` all use HTML. For images return `<img>` elements, optionally
alongside prose. For video, set `contentType: ContentType.Video`. The reader and `nekori-plugins`
preview understand these direct playback directives in `html`:

```html
<meta name="nekori-video-mode" content="direct">
<meta name="nekori-video-type" content="m3u8">
<meta name="nekori-video-url" content="https://example.org/episode/master.m3u8">
```

Escape dynamic attribute values. Supported direct types are `m3u8`, `mpd`, `video-file` and
`iframe` (HTTP(S) embed URL), with no `hls` or `dash` aliases. Optional `nekori-video-poster`
and `nekori-video-thumbnails` name a poster and thumbnail VTT; `<meta id="nekori-video-disable-progress">`
disables progress. The reader interprets these directives; the SDK validates the result envelope.
Keep cache, prefetch and checkpoint policy in the result fields.

For custom playback, reader-side scripts can use `window.nekori.player` (`playHls`, `playDash`,
`playDirect`, `playIframe`). Use standard HLS settings and DASH `{settings,protectionData}`.
The backend [plugin WebView](../../docs/webview.md) is a separate page. Android downloads support
direct files and supported HLS streams, not DASH, DRM or iframe playback. See the Template exercise
in `nekori-plugins/docs/quickstart.md` for mixed chapters and `plugins/multi/M3UPlayer` for direct HLS.

## Host bindings and RPC

`init()` creates independent in-memory storage and a source registry. It uses standard host/global
`fetch`. Storage survives removal/reload in that instance. `inspect:` keys discard persistence commits.
Pass [HostBindings](src/runtime/types.ts) for `storage`, `modules`, `fetch`, `getUserAgent`, `core`
identity, `webview` and diagnostics. `modules` may be a map or a factory receiving scoped capabilities.
`ctx` gives each operation `core`, `baseUrl`, immutable effective `settings`, `signal`, `fetch` and
synchronous JSON `storage`. Consume response bodies inside the operation. Retained context fetch
and storage functions expire when the operation closes. V3 storage expiry is an absolute timestamp
or Date; a top-level null or undefined deletes the key.

`createStorageBindings` adapts `loadPluginStorage` and `applyPluginStorageMutation` to the shared
[journal](src/runtime/storage-journal.ts). Apply the whole mutation batch before acknowledging it.
Keep `hostState` separate from plugin database `set`/`delete`/`clear` and `webStorage` snapshots.
Operations flush even on failure; failed persistence can leave pending writes for retry. Custom
`StorageBindings` need protected state support for durable V3 edits and activation.

`runtime.methods` is the [RPC allowlist](src/runtime/methods.ts). Call
`runtime.call(method, args, {signal?,sessionId?})`. Source calls require `{id,key?}` plus their canonical
arguments. `plugin.load` returns metadata, and `plugin.unload` finalizes/removes a source. The other
`plugin.*` methods are `metadata`, `homepage`, `homepageAction`, `search`, `details`, `getChapterPage`,
`chapter`, `filters`, `settings`, `settingSet`, `filterSuggestions` and `resolveUrl`.
`filters`/`settings` return `{definitions,values}`; there are no duplicate definitions-only methods.
The old `eval`, `popularNovels`, `searchNovels`, `parseNovel`, `parsePage`, `parseChapter`,
`storageGet`, `storageSet` and `webStorageSet` RPCs reject. There is no public `.evaluate` escape hatch.

Use one production key per source ID. Separate `inspect:` keys evaluate code and can run
`getSettings`, but skip V3 base resolution, broadcasts and foreground workflows. Removal or
replacement aborts the generation, closes delivery and waits for active operations before final
flush. A drain timeout (default 10 seconds) can block replacement. Cancellation is cooperative;
neither a cancelled wait nor a failed handler rolls back acknowledged writes.

### Permissions and document storage

`host.capabilities` returns `{documentStorage,requestPolicy:{version:1,rules}}`. Rules combine
declared HTTP(S) match patterns (e.g. `https://*.example.org/*`) with valid declared and resolved
base origins, even when `hostPermissions` is absent or `[]`. Pattern paths do not restrict access.
Duplicate or malformed declarations reject. `init({ capabilities: { enforceHostPermissions: true } })`
enables checks on managed cookie operations, explicit chapter origins and plugin WebView `load`
and `loadHtml` targets. Android and the Electron dev host currently set this to false. This option
does not sandbox ordinary fetch, XHR, redirects or browser subresources.

If `documentStorage` is true and the binding supports it, `host.documentStorageSet` takes
`{id,key?,localStorage,sessionStorage}` with string maps and returns `null`. This legacy snapshot
capability is independent of `webview.run` and source metadata.

## Activation and settings

Ordinary `load` suffices for a standalone example. For an installed source the host owns artifact
identity and file verification. Android identifies code plus artifact assets; the Electron dev host
hashes the compiled code. These IDs are independent of the manifest version and SDK fingerprint.

1. On first acceptance or change, call `host.activationCommit` with `{id,key?,code,artifactId,
   expectedArtifactId,transitionId,language?,languageDirectory?}`. Use `null` for no predecessor
   and a unique transition ID. The runtime checks the predecessor and acknowledges protected state
   before publishing the candidate. The RPC returns `null`; use `runtime.get(key ?? id)` afterward.
2. On later loads pass the matching `artifactId`. An ordinary load cannot establish or change an
   accepted ID. Reattaching the same verified code and load options can reuse the active handle.
3. For a foreground workflow call `host.sessionBegin` with `{id,key?}`. Pass the returned
   `{sessionId}` in the **third** `runtime.call` argument for workflow operations. End with
   `runtime.call('host.sessionEnd', {id,sessionId})` (include `key` when different). Bound handle
   methods do not take workflow options. Background calls omit the token.

| Setting `persistence` | Lifetime |
|---|---|
| `persistent` (default) | Protected overrides survive reloads and accepted updates. |
| `session` | Writes require an active workflow. Other workflows and background calls see their own values or defaults. End, unload or a changed activation clears the session. |
| `until-update` | Writes require a verified accepted artifact. A changed activation clears these overrides; restart, inspection and same-artifact attachment do not. |

Setting value fields support optional boolean `requiresRestart`. Set it to `true` for host-visible
restart/reload guidance when a setting configures load-time behavior. Omitted or `false` carries
no such guidance. Writes and observer delivery remain immediate. The flag is not allowed on
filters or layout nodes, and `true` is invalid with `persistence: 'session'`, because unloading or
restarting discards that workflow's overrides. Persistent and UntilUpdate overrides survive restart.
Number/Range already support integer values with `step: 1` and an integer `min` (or no `min`);
hosts format the numeric display.

`host.settingsExport` requires boolean `includePrivatePreferences` and returns
`{schemaVersion:1,pluginId,persistent,untilUpdate?:{artifactId,values}}`. Sessions are excluded.
When false, password fields and private keys (`__PRIVATE_` prefix by default, configurable via
`isPrivateSettingKey`) are excluded. `host.settingsRestore` accepts this as `snapshot`, validates
the keys and values, and patches only provided fields. Foreign artifact values do not replace
local until-update overrides. Both calls also take `{id,key?}`.

To reset a loaded source, the host calls:

```ts
await runtime.call('host.settingsReset', { id }, { sessionId });
const current = await runtime.call('plugin.settings', { id }, { sessionId });
```

Include `key` alongside `id` for a distinct runtime key. Reset returns `null` on success. A V3
reset removes all persistent and until-update overrides, including private, obsolete and hidden
keys. It keeps the accepted artifact and clears only the supplied workflow's session overrides.
Omit the third argument to keep all sessions. The token remains valid. Inspection cannot reset.
Future reads use the plugin's current defaults. An empty restore packet leaves existing overrides
in place. Legacy sources share their storage with settings, so only currently declared setting
keys are deleted. Other plugin data and WebStorage are preserved.

Reset uses the same serialized writes and commit acknowledgements as other settings changes.
V3 removal events use `ChangeCause.Host` and `newValue.present === false`. A failed flush may be
retried by the storage journal. If the read after a successful reset fails, retry only the read.
Load-time base URLs and rate limits still require reload or restart.

Subscribe via `events.on(NekoriEvents.Ready, ...)`, `SettingChange` or `StorageChange`. Ready runs
after production publication with `{ctx}`. Changes carry `{ctx,key,oldValue,newValue,cause}`;
each value uses `{present:false}` or `{present:true,value}`. Delivery is asynchronous and bounded.
Observer failures are reported via `onDeliveryReport` or warnings and do not undo acknowledged
changes. Capacity limits can reject new writes before commit. See the [lifecycle tests](tests/runtime-backend-lifecycles.test.mjs).

## Catalog and installed metadata

`pluginCatalog.normalize({entries,allowEmpty?})` returns `{schemaVersion:1,items}`. Each item contains
only `apiVersion:3`, `id`, `name`, `version`, `lang`, `baseUrl`, `defaultContentType`, `contentWarning`,
download `url` and `assets:{iconUrl?,customJSUrl?,customCSSUrl?}`. Omitted listing assets normalize
to `{}`; CSS/JS-only declarations are supported. Provided paths and URLs must be valid and nonblank.
Pass an array of legacy or
authored V3 listings, or a canonical envelope. Empty arrays are accepted unless `allowEmpty` is
false. Raw V3 listings require an exact language label and HTTP(S) base URL. `hostPermissions`
and `outputTarget` are validated when supplied but omitted from canonical listings. Missing or
invalid legacy site strings normalize to `baseUrl: ''` (unknown, no implicit grant). Listing data
is not executable compatibility proof.

`pluginCatalog.normalizeMetadata({metadata})` normalizes old installed sidecars or validates a
canonical cache, returning exactly:

```ts
type MetadataEnvelope = {
  schemaVersion: 1;
  metadata: RuntimeMetadata;
  catalog?: {
    url?: string;
    assets?: { iconUrl?: string; customJSUrl?: string; customCSSUrl?: string };
  };
  host: { customJSFile?: string; customCSSFile?: string; repositoryUrl?: string };
};
```

Source output paths in `metadata`, catalog download URLs and host installed filenames are distinct;
flattened legacy aliases are never returned. Both normalizers accept parsed JSON without executing plugin code or
requiring a loaded source id. Root exports provide `normalizeCatalog`, `normalizeCatalogMetadata`
and their canonical types.

Validate the entire canonical request/assets/catalog/host envelope before offline reuse; schemaVersion
alone is not validity. Catalog URLs must be credential-free HTTP(S), while runtime baseUrl may retain
non-HTTP legacy text; native file references remain safe installed filenames, not source output paths.
Android can reuse a valid canonical cache while JavaScript is unavailable. An old raw cache still
requires package normalization: when the runtime is down, preserve its bytes, finish scanning and
record unresolved sources as unavailable, keeping registration readiness false for existing retry
barriers. Never invent filename identity. A scan using only canonical caches may be ready while
Hermes is down; readiness is not a runtime-health guarantee. Recovery uses existing manager refresh.

The optional `@nekori/api/react-native` export provides `createReactNativeModules`,
`createStorageBindings` and `runtimeIdentity`. Import it only in a compatible RN host; the root and
`@nekori/api/plugin` author SDK remain platform-neutral. Legacy `require('@libs/*')` compatibility
libraries are private package implementation details. RN factories need native cookie, user-agent,
fetch and storage bindings; they do not start RN or install Android/native dependencies.

## Legacy compatibility

The resolver provides `@libs/fetch`, including `fetchViaWebview`, and `@libs/pluginError`
only for legacy code. `fetchProto` sends a binary gRPC-web frame and returns the decoded
protobuf message. The transport supplies request headers. The V3 SDK omits these helpers.
A V3 bundle that captured a legacy module before identifying itself is rejected at load.

With `v3Only` off, bundles without `apiVersion` enter the private adapter. Explicit API versions
other than 3 reject. A supplied legacy `minApiVersion` must be an integer from 1 to 3 at load;
catalog discovery checks the positive integer shape without imposing the executable ceiling.
Legacy settings use their original raw storage keys. Only the adapter rebuilds legacy `{type,value}`
filters. A configurable LNReader source can initially have an empty site; reload after saving it.

Authored V3 validators remain strict. The legacy adapter privately retains historical receivers,
getters, optional-module warning/undefined behavior, storage keys and omitted default-filter identity.
Methods/getters use the original receiver, including private fields; no surrogate receiver is public.
A legacy bundle can declare an own boolean `supportsLatest: false` to omit the Latest action.
Without that explicit declaration, legacy bundles retain the historical Latest action. The adapter
does not inspect code or infer support from an ID or version. Authored V3 bundles declare their own
homepage actions.

LNReader browse/search requests only the current page, returning `hasNextPage: true` until the source
returns an empty list. Original Nekori v1/v2 short pages probe the next page to determine this flag.
Full pages (20+) return true, empty pages false; probe failure is conservative and cancellation
propagates. Exact handler/payload/page probe cache entries expire after sixty seconds, bounded to five.
Authored `hasNextPage:false` never probes.

Initial legacy paged chapter groups stay in an internal cache. Canonical details expose page one;
`getChapterPage` retrieves other supplied groups or requests the source page. Numeric page hints are
never public volume labels. A legacy `parsePage` method alone does not imply pagination: complete lists
and named volumes remain intact when `totalPages` is absent or zero. An empty initial list may be
recovered with `parsePage(path, '1')`. If initial paged groups omit page one, details fetches it rather
than relabeling a later group; failed requests never become cached empty successes. Dates use only
existing Day.js validity/conversion matching LNReader; valid dates become strict ISO UTC, invalid or
relative prose is preserved as a display-only `releaseLabel`, never as a timestamp. No date dependency or
relative-date inference is added. Zone-less dates retain Day.js local-time semantics; UTC output
does not imply the source supplied a timezone.
Legacy checkpoints with missing/blank messages receive `Chapter requires interaction`; HTML is preserved and
both cache/prefetch restrictions apply. LNReader entity normalization runs in the private adapter.
Every normalized content result then passes the same strict V3 validation and capability checks.

## Development

Use the [workspace commands](../../README.md#development) with Node 24 and pnpm 10.33.0.
The package owns the pure helper regressions for chapter content, filter values, HTML/Markdown
and plugin errors. Android runs its native-binding tests separately. See [Git consumption](../../README.md#consuming-from-git)
and [local consumer development](../../README.md#local-consumer-development) for Android and Electron setup.
RN hosts need the matching native dependencies, [platform manifest](react-native-platform.json)
and [patches](../../patches). The generated source fingerprint identifies expected build inputs;
it is not native attestation. Preserve [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
