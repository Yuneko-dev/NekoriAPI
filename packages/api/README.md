# @nekori/api

Versioned plugin SDK, validators, evaluator and LNReader/Nekori v1/v2/v3 adapters used by
Nekori's headless RN/Hermes host. This package lives in the independent nekori-others workspace, alongside its own
lockfile, development tooling and RN dependency patches. It has not been
published to a registry by this change.

The root entry and author SDK are platform-neutral. The optional `@nekori/api/react-native`
entry supplies the shared RN module surface and imports native Buffer/crypto dependencies;
import it only in a compatible RN host. A Node host using the root entry does not gain those
native modules, Android cookies or Android persistence automatically.

## Initialize a host

```ts
import init from '@nekori/api';

const runtime = init();
await runtime.load('example', commonJsBundle, 'example', true, {
  language: 'English',
});
const result = await runtime.call('plugin.details', {
  id: 'example',
  path: '/work/opaque-path',
});
await runtime.remove('example');
```

`commonJsBundle` is the compiled plugin code, with `module.exports.default`; `load` does not
read a file, compile TypeScript or fetch a catalog. Its arguments are
`load(id, code, runtimeKey = id, validateId = true, options = {})`. The returned value is the
host compatibility facade. `options.language` accepts an exact catalog language label;
`languageDirectory` supports V3's directory-based automatic language resolution when the
manifest omits `lang` or uses `null`. An explicit valid manifest language takes precedence.

`init()` creates an independent plugin registry and in-memory storage. It uses the host's
global standard `fetch` when an operation needs it. Storage survives unload/reload within
that runtime instance, and is lost when the instance/process is discarded. The default also retains
legacy local/session WebStorage snapshots in memory; V3 does not expose that snapshot API. Inspection keys
beginning `inspect:` do not commit their storage changes. This default supplies no legacy
third-party library map; inject the libraries required by the plugins you load.

Pass `HostBindings` to configure a real host:

| Binding | Purpose |
|---|---|
| `fetch` | Standard fetch delegate; RN production passes RN fetch |
| `storage` | Hydrate, synchronous storage module, flush and remove lifecycle |
| `modules` | Named module objects exposed to evaluated plugin `require` |
| `getUserAgent` | App UA for image-request defaults |
| `core` | Version/RN/Hermes/SDK identity reported in local context |
| `warn` | Unknown-module diagnostics |
| normalization callbacks | Optional legacy chapter/novel/page normalization overrides |

`StorageBindings` requires `hydrate(id, key)`, `module(key)`, `flush(key)` and `remove(key)`.
`module` supplies synchronous `storage`; optional `get`, `set` and `setWebStorage` support
legacy native settings and document storage operations. A successful synchronous `set` stages
work; it does not prove durable storage. Calls flush in finalization, including failures.

The Android host uses the shared RN factories:

```ts
import init from '@nekori/api';
import {
  createReactNativeModules,
  createStorageBindings,
  runtimeIdentity,
} from '@nekori/api/react-native';

const runtime = init({
  core: runtimeIdentity,
  fetch: (...args) => fetch(...args),
  getUserAgent,
  modules: createReactNativeModules({ getUserAgent, cookies, fetch }),
  storage: createStorageBindings(storageHost),
});
```

Here `getUserAgent` and `cookies` are native host bindings. `storageHost` implements
`loadPluginStorage(pluginId): Promise<string>` and
`applyPluginStorageMutation(pluginId, mutationsJson): Promise<unknown>`. The existing Android
NativeHostApi supplies them. The factories do not start React Native or install a native host.

`runtimeIdentity` describes the expected build: package version, pinned RN/Hermes versions and a
fingerprint generated from package TypeScript source, dependency declarations and
`react-native-platform.json`, including its five declared patch hashes. `pnpm run build` runs
`generate-identity.mjs` first. This is not native attestation: the consuming host must still ensure
its installed native binaries, dependency resolutions and patches match those declarations.

## Author a V3 plugin

```ts
import {
  definePlugin, PluginLanguage, HomepageType, NekoriEvents, ChapterLayout,
  ChapterState,
} from '@nekori/api/plugin';

export default definePlugin({
  apiVersion: 3,
  id: 'example', name: 'Example', version: '1.0.0',
  lang: PluginLanguage.English,
  baseUrl: 'https://example.org',
  assets: { icon: 'icon.png' },
  hostPermissions: ['https://example.org/*'],
  renderHomepage: () => [{ type: HomepageType.Popular }],
  details: ({ path }) => ({
    path, title: 'Example', layout: ChapterLayout.Flat, chapters: [],
  }),
  chapter: () => ({ state: ChapterState.Ready, html: '<p>Example</p>' }),
}, events => {
  events.handle(NekoriEvents.HomepageAction, () => ({
    items: [], hasNextPage: false,
  }));
});
```

Build backend code as CommonJS and keep `@nekori/api/plugin` external. The evaluator supplies
that SDK module from the same instance as its dispatcher, so registered handlers remain
available. The root import initializes hosts; the `/plugin` import is for plugin authors.
Source assets describe output filenames/relative paths; this package does not build or install
those files. `hostPermissions` declares requested access; it does not grant or enforce access.

## Calls and results

`runtime.methods` is the allowlist used by Android's typed RPC registration.
`runtime.call(method, args)` requires `args.id`; optional `args.key` chooses a loaded runtime
key. Capabilities and AbortSignals remain local, and are not serialized in these arguments.

| Methods, all prefixed `plugin.` | Purpose |
|---|---|
| `load`, `unload`, `eval` | Load/finalize, unload/finalize, compatibility expression evaluator |
| `metadata`, `resolveUrl` | Effective metadata; awaited URL resolution `{ url }` |
| `storageGet`, `storageSet`, `webStorageSet` | Legacy settings/storage transport; V3 settings overrides use a separate collection; V3 rejects DOM WebStorage snapshots |
| `popularNovels`, `searchNovels` | Native browse DTO `{ novels, hasNextPage?, totalPages? }` |
| `filters`, `filterSuggestions`, `settings` | Native-compatible schema/value DTOs and suggestions |
| `parseNovel`, `parsePage`, `parseChapter` | Native details, chapter page and structured chapter DTOs |
| `homepage`, `homepageAction`, `search` | V3 descriptors and unwrapped `Page<Work>` results |
| `details`, `getChapterPage`, `chapter` | V3 results, retaining the shipped chapter capability checks |
| `settingsDefinitions`, `filterDefinitions`, `settingSet` | V3 schemas and validated persistent override writes |

The modern methods require a V3 plugin; allowlisting a name does not add it to legacy plugins.
`eval` remains a compatibility escape hatch, not the normal operation path or a security sandbox.

For example, `plugin.chapter` requires `{ id, path, work }` with the exact raw chapter and parent
work paths. `plugin.homepageAction` takes `{ id, action, page, filters? }`;
`plugin.search` takes `{ id, query, page, filters? }`; `plugin.getChapterPage` takes
`{ id, path, page }`. Pages are independent positive 1-based numbers. `plugin.settingSet`
takes `{ id, storageKey, value }`. `plugin.resolveUrl` takes `{ id, path, isNovel? }`.

V3 settings overrides are stored as one JSON collection under `__nekori_api_v3_settings`.
They are separate from arbitrary plugin storage keys. Definitions resolve before defaults,
base URL and immutable operation settings. Reading defaults does not write them. Persistent
writes are validated; session/until-update writes are unsupported.
V3 load also resolves the initial settings/base URL, so an invalid settings schema fails during
load rather than waiting for the first chapter operation.
Native schema conversion retains supported controls alongside Unsupported TODO rows for richer
input types/lifetimes. Android shows disabled setting rows or filter headers for those entries;
unsupported writes still reject. Modern schema calls preserve the original validated definitions.

Legacy plugins retain method receivers/getters, old filters/settings, optional-module
warning/undefined behavior, sync JSON storage/raw Dates/absolute expiry, cookies supplied by
host bindings and legacy HTML adaptation. Source IDs and package identity remain native-host
responsibilities; raw paths must remain unchanged at every boundary.

## Build, test and extract

From this package directory, with dependencies installed:

```sh
pnpm run type-check
pnpm run build
pnpm test
pnpm pack
```

From the nekori-others root, `pnpm build`, `pnpm test` and `pnpm check` use this workspace's
own installed tooling. Consumers install this package from NekoriAPI Git using an immutable full SHA and
`&path:/packages/api`; see the [workspace setup](../../README.md#consuming-from-git).
The `prepare` lifecycle builds `dist` before Git packing; pnpm 10 consumers must allow
`@nekori/api` in `onlyBuiltDependencies`. No sibling checkout is needed.
The build emits ESM JavaScript/declarations in `dist`; its script fixes relative ESM extensions.
Build helpers `generate-identity.mjs` and `fix-esm-imports.mjs` live at the package root.
Tests use Node's `registerHooks` loader API and TypeScript transpilation, so use a Node version
that provides that API. `pnpm pack` prepares an artifact; it does not publish the package.
For core/SDK extraction, preserve the whole package directory and install its declared dependencies.
The RN-only subpath additionally requires matching native dependencies and RN 0.87 host integration,
including the dependency patches and pinned resolutions declared by this workspace's
[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml), [lockfile](../../pnpm-lock.yaml) and
[`patches`](../../patches) directory. A plain install of the extracted package does not carry those
parent workspace patches automatically; port that configuration into the consuming RN workspace.
Preserve [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) when extracting or
redistributing the package; incorporated code retains its upstream licensing.

## Current limits

The implemented subset and native TODO table are maintained in
[implementation.md](../../../nekori/docs/plugin-v3/implementation.md). In particular, custom homepage
native UI, richer input widgets/lifetimes, post-commit broadcasts, permissions enforcement,
explicit chapter origin/document-start, native cancel/generation/drain, HBC and Windows/Electron
hosting remain incomplete. Local SDK scopes implement cooperative cancellation and bound I/O;
`runtime.call` has no invoke/cancel control plane. Node tests do not prove RN/OkHttp cancellation,
Android storage durability, WebView/media or desktop parity. Validation results belong to dated
receipts; this README does not claim a completed device acceptance run.
