# @nekori/api

Canonical V3 source runtime and author SDK. LNReader and Nekori v1/v2 bundles are converted
privately during load; every host-facing source and response uses the V3 contract.
The package has its own lockfile, development tools and matching RN dependency patches.

This page documents the contract, not an acceptance report. Consumers must verify their exact
Git artifact and host integration separately; it provides no sandbox, native or device guarantee.

## Public imports

| Import | Surface |
|---|---|
| `@nekori/api` | Portable `init`, canonical handle/metadata types and catalog/cache normalizers |
| `@nekori/api/plugin` | Portable author SDK, schemas, validators and operation scopes |
| `@nekori/api/react-native` | RN module/storage factories and runtime identity |
| `@nekori/api/react-native/storage` | RN storage factory and binding types |

These are the complete public package entries. Legacy/runtime/helper deep-import subpaths and
native-DTO aliases are not supported. Plugin `require('@libs/*')` compatibility modules are supplied
by the injected module map; they are not public package subpaths or host RPCs.

## Initialize a host

```ts
import init from '@nekori/api';

const runtime = init();
const source = await runtime.load('example', commonJsBundle, 'example', true, {
  language: 'English',
});
const details = await source.details({ path: '/work/opaque-path' });
const chapter = await source.chapter({ path: '/chapter/opaque', work: details.path });
await runtime.remove('example');
```

`load(id, code, runtimeKey = id, validateId = true, options = {})` evaluates a compiled CommonJS
bundle (`module.exports.default`). It does not read files, compile TypeScript or fetch a catalog.
`options.language` supplies an exact catalog language label; `languageDirectory` supports authored
V3 automatic language resolution. An explicit authored language takes precedence.

`load` and `get(runtimeKey)` return the same frozen `LoadedSource` handle:

- `metadata`: deeply frozen initial `RuntimeMetadata` snapshot.
- `homepage()`, `homepageAction({action,page,filters?})`, `search({query,page,filters?})`.
- `details({path})`, `getChapterPage({path,page})`, `chapter({path,work})`.
- `filters()`, `settings()`, `settingSet({storageKey,value})`,
  `filterSuggestions({kind?:'filter'|'setting',filterKey,query,values?})`.
- `resolveUrl({path,kind:'work'|'chapter'})` returning `{url}`.

Use `search({query: '', page, filters})` for filter-only submissions. Keyword searches may
include the same filters. When filters are omitted, the authored search receives `{}` and does
not resolve the filter schema. Explicit submissions receive validated values with defaults filled
in. Homepage cards are independent actions. The legacy adapter maps filter-only submissions to
`popularNovels` and preserves the old two-argument keyword search.

**Input autocomplete.** Text and MultiText fields in both filters and settings opt in with
`autocomplete: true`. Register `events.handle(NekoriEvents.InputAutocomplete, handler)`; the
request event is `input.autocomplete`. Its payload carries `kind: 'filter' | 'setting'`, `key`,
`query`, `values` and `ctx`; return `{label,value}[]`. Settings suggestions receive the current
draft values without persisting them. An omitted host `kind` defaults to `'filter'`.
Authored V3 plugins must use this name; the previous `FilterAutocomplete` / `filter.input`
event is removed. Legacy `getFilterSuggestions` remains handled privately by the adapter.

**Checkbox option groups.** Render each `InputType.Checkbox` or `InputType.XCheckbox` filter as
one expandable group of choices under its label, not as unrelated fields. A checkbox group
stores one array of option values; an excludable group stores one `{include, exclude}` pair
of arrays. Use the same controls for legacy `Checkbox` and `XCheckbox` after adaptation.
Searching within a long group or collapsing it must not clear hidden choices. `InputType.Group`
instead groups multiple fields for layout: it has `children` but no key or value of its own.

Handles keep runtime keys private. A handle becomes unusable after removal or replacement.
`metadata` records the initial snapshot; `runtime.call('plugin.metadata',{id,key?})` resolves current
settings and base URL again. There is no public raw plugin, evaluator, legacy DTO alias or direct
plugin-storage RPC. Bound operations use the same validation/projection and storage finalization
as typed calls; unsupported optional operations reject rather than exposing a legacy method.

`RuntimeMetadata` contains only `apiVersion:3`, `id`, `name`, `version`, optional `lang`, `baseUrl`,
`defaultContentType`, `contentWarning`, `imageRequestInit` and optional source `assets`.
`assets`, when present, is `{icon,customJS?,customCSS?}` with source output paths, not download URLs.
`imageRequestInit` contains optional string `method`/`body` and string-valued `headers`. The snapshot
is detached and deeply frozen, including asset and request/header objects; it never retains a raw
Headers object, non-string header graph or receiver reference.
Author-local `Headers` and fetch-binding `FormData` support is separate; it does not make either
object part of canonical metadata or widen its readonly host type.

Runtime metadata is not an authored `Manifest`: historical version/language labels and non-HTTP
legacy base URLs remain source data. Normalization does not fabricate missing permissions/assets
or make legacy data pass strict author validation. `site`, `contentType`, `minApiVersion`,
`isNekoriPlugin`, `origin`, `sourceApiVersion` and `webStorageUtilized` are not metadata fields.
Every outgoing object is constructed from canonical fields, recursively including work/page/details,
chapter content, homepage, schemas and options. Validation alone, or spreading raw objects and
deleting known legacy keys, is insufficient. Raw paths stay byte-for-byte source identities.

## Host bindings and RPC

`init()` creates independent in-memory storage and a source registry. It uses standard host/global
`fetch`. Storage survives removal/reload in that instance. `inspect:` keys discard persistence commits.
Pass `HostBindings` for real `storage`, `modules`, `fetch`, `getUserAgent`, `core` identity and `warn`.
`StorageBindings` supplies `hydrate`, synchronous `module().storage`, `flush`, and `remove`;
optional `set` and `setWebStorage` implement host persistence/document snapshots.
Every operation finalizes plugin storage, including failures. A staged write does not prove durability.

`runtime.methods` is the typed RPC allowlist. Source calls require `{id,key?}` plus their canonical
arguments. `plugin.load` returns metadata, and `plugin.unload` finalizes/removes a source. The other
`plugin.*` methods are `metadata`, `homepage`, `homepageAction`, `search`, `details`, `getChapterPage`,
`chapter`, `filters`, `settings`, `settingSet`, `filterSuggestions` and `resolveUrl`.
`filters`/`settings` return `{definitions,values}`; there are no duplicate definitions-only methods.
Pages are independent positive 1-based numbers with explicit boolean `hasNextPage`.
The old `eval`, `popularNovels`, `searchNovels`, `parseNovel`, `parsePage`, `parseChapter`,
`storageGet`, `storageSet` and `webStorageSet` RPCs reject. There is no public `.evaluate` escape hatch.

Canonical work rows use `title`; details use arrays and an explicit `layout`. A source-specific status is
represented as `status: 'Unknown'` with an optional verbatim, display-only `statusLabel`. Chapters use `title`,
`number`, optional ISO `releasedAt` or a display-only `releaseLabel`, and `scanlators`; chapter pages return `{chapters}`. Chapter
content uses `state`, `contentType`, `html`, `message` and cache/prefetch policy. No result contains
`compatibility`, `sourcePage`, `releaseText` or source-format flags. Filter input values are plain
canonical values; reconstruction of legacy `{type,value}` wrappers is private to the adapter.

Generic host operations keep document capabilities outside source identity:
`host.capabilities({id,key?})` returns `{documentStorage:boolean}`;
`host.documentStorageSet({id,key?,localStorage,sessionStorage})` stages document snapshots and returns
`null`.
The host uses this capability without detecting a source's authored format.

## Catalog and installed metadata

`pluginCatalog.normalize({entries,allowEmpty?})` returns `{schemaVersion:1,items}`. Each item contains
only `apiVersion:3`, `id`, `name`, `version`, `lang`, `baseUrl`, `defaultContentType`, `contentWarning`,
download `url` and `assets:{iconUrl,customJSUrl?,customCSSUrl?}`. It accepts legacy listings or a
canonical schema-versioned envelope. Authored V3 catalog input stays strict; legacy conversion is
package-owned. Catalog base/download/asset URLs receive their own HTTP(S) safety validation,
separate from normalized runtime base URLs. Listing data is not executable compatibility proof.

`pluginCatalog.normalizeMetadata({metadata})` normalizes old installed sidecars or validates a
canonical cache, returning exactly:

```ts
type InstalledMetadataCache = {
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
flattened legacy aliases are
never returned. Both normalizers accept parsed untrusted data without executing plugin code or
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

## Author a V3 plugin

Use `definePlugin` from `@nekori/api/plugin`, with a strict `apiVersion:3` manifest, source assets,
host permissions, `renderHomepage`, `details`, `chapter` and a registered `HomepageAction` handler.
Author SDK methods `getFilters`/`getSettings` remain schema definitions, independent of host RPC names.
Build as CommonJS, keeping `@nekori/api/plugin` external so the evaluator supplies its own SDK instance.
`hostPermissions` describes requested access. Cookie/chapter-origin checks are disabled by default;
`init({ capabilities: { enforceHostPermissions: true } })` opts a host into those limited checks.
This does not restrict general fetch, XHR or browser networking. Android currently locks its
Advanced control off pending completion of this optional behavior.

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

V3 settings use a private override collection, while legacy adaptation writes original raw keys.
Reading defaults does not persist them. Session/until-update lifetimes are not implemented; writes
reject. Schemas preserve supported and richer definitions so the host owns widget mapping.

## Build and extraction

Use Node 24 and pnpm 10.33.0. From the workspace root run `pnpm install --frozen-lockfile`,
`pnpm build`, `pnpm test`, and `pnpm check`. The package emits ESM/declarations to `dist`; tests use
Node registerHooks and TypeScript transpilation. `pnpm pack` builds an artifact without publishing.
The package owns pure helper regressions, including the chapter-content, filter-value, HTML/Markdown
and plugin-error suites moved out of Android. The Android host's `test` script covers its remaining
native-binding tests; the old host `test:chapter`/`test:plugin-error` scripts are removed.

Consumers pin an immutable full Git SHA with `&path:/packages/api` and permit only `@nekori/api`
preparation through `onlyBuiltDependencies`; see [workspace setup](../../README.md#consuming-from-git).
RN extraction also needs the matching native dependencies, versions and patches declared in
`react-native-platform.json`, the workspace lockfile and [patches](../../patches).
The generated source fingerprint is identity metadata, not native attestation.
Preserve [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).

Native custom homepage/richer widgets, setting lifetimes, permissions enforcement, broadcasts,
explicit chapter origin/document-start, native cancellation/generations/drain, HBC and Windows/Electron hosting
remain incomplete. Local operation scopes do not establish native cancellation or device acceptance.

## Chapter thumbnails and banners

Chapter `cover` remains an optional image URL. Optional `coverAspectRatio` is width / height, must be positive and finite, and requires a cover. Canonical output clamps it to 0.5..2; omission keeps existing payloads unchanged and hosts use 1. The pure `normalizeThumbnailAspectRatio` helper is exported from the root and plugin SDK.

Details may include `banner?: string | null`; null explicitly clears a previous banner. Android's banner rendering and chapter content-access states remain TODO. Thumbnail metadata is separate from chapter HTML and does not grant access or change checkpoint/download policy.

## Plugin WebView

The eight-operation browser capability and LNReader fetchViaWebview adapter are documented in [WebView API](../../docs/webview.md). Hosts inject a native backend; common logic remains in this package.
