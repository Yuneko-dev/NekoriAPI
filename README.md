# NekoriAPI

This private pnpm workspace builds `@nekori/api`, the shared plugin SDK and runtime. The Android
app hosts it in headless React Native/Hermes and accepts authored V3 and adapted legacy sources.
The `nekori-plugins` Electron development host uses the portable runtime in V3-only mode.

- **Plugin authors:** start with the [V3 plugin authoring guide](docs/v3/README.md), including a typed HTTP/parser example, operations, inputs, settings and testing. See also [chapters and media](packages/api/README.md#chapters-and-media) and [plugin WebViews](docs/webview.md).
- **Host developers:** [Load a source](packages/api/README.md#initialize-a-host), [manage activation and settings](packages/api/README.md#activation-and-settings), or [normalize catalogs and installed metadata](packages/api/README.md#catalog-and-installed-metadata).
- **Working example:** [TypeScript source fixture](packages/api/tests/fixtures/backend-v3-source.ts) and [its CommonJS runtime tests](packages/api/tests/public-sdk-backend-fixture.test.mjs).

## Development

Use Node 24 and pnpm 10.33.0. From this directory:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm check
```

| Command from the workspace root | Scope |
|---|---|
| `pnpm build` | Refresh the tracked RN identity, compile ESM and declarations to `packages/api/dist`, then fix relative import extensions. |
| `pnpm test` | Run the package's Node tests against TypeScript source via `registerHooks`, including the SDK fixture, adapters, lifecycle and WebView tests. |
| `pnpm check` | Run `pnpm type-check`, `pnpm lint` and `pnpm format:check` on package source. Tests and builds are separate. |
| `pnpm --dir packages/api pack` | Prepare and pack the API package locally without publishing. |

For a focused test, run this from the repository root (replace the test filename as needed):

```sh
node --import ./packages/api/tests/register-typescript.mjs --test packages/api/tests/webview-lifecycle.test.mjs
```

The optional RN bindings target React Native 0.89.1, React 19.3.1 and Hermes compiler
260318099.0.9. Native capabilities, plugin builds, browser integration and reader playback are
tested in their respective hosts. This workspace does not start those hosts.

Imported fetch helpers stay cancellable when the caller aborts or the plugin unloads. The RN
adapter releases per-request signal listeners at XHR completion (the entire body is already local).
Portable streaming hosts keep the composed signal on the original response and its clones.
With no native signal composition or a nonstandard caller signal, the portable fallback keeps one
link per distinct caller and loaded generation until either aborts, not one per request.

## Consuming from Git

The repository is [Yuneko-dev/NekoriAPI](https://github.com/Yuneko-dev/NekoriAPI).
Android's `js-runtime` installs the package subdirectory pinned to an immutable full commit SHA:

```json
{
  "dependencies": {
    "@nekori/api": "git+https://github.com/Yuneko-dev/NekoriAPI.git#<FULL_COMMIT_SHA>&path:/packages/api"
  }
}
```

With pnpm 10.33.0, allow only this package's preparation in the consuming workspace:

```yaml
onlyBuiltDependencies:
  - '@nekori/api'
```

The package's `prepare` lifecycle builds ESM/declarations before Git packing; consumers
receive `dist` and RN source without checking out this repository beside their app.
Keep the consuming lockfile committed and install with `pnpm install --frozen-lockfile`.
Preparation requires scripts enabled, Node 24, pnpm and access to GitHub/the dependency registry.
Changing `main` does not update a SHA-pinned consumer; update its SHA and lockfile explicitly.

The Android host retains its own patched RN installation. Its [five dependency patches](patches)
and pinned RN/Hermes versions must match [the platform manifest](packages/api/react-native-platform.json).
From the Android root, use `pnpm --dir js-runtime install --frozen-lockfile`, then
`pnpm --dir js-runtime run check` and `pnpm --dir js-runtime run test` for the host bindings.

## Local consumer development

Run `pnpm build` here after API source edits. Then choose the consumer:

- **Android:** after installing the pinned dependency, run
  `node js-runtime/use-local-api.mjs ../NekoriAPI/packages/api` from the Android root (adjust the
  path if needed). This replaces files in the installed package with a snapshot. Repeat after
  rebuilding; use a clean frozen install to restore the pinned package. Neither Git pin nor
  lockfile tracks this override.
- **nekori-plugins:** `npm run setup` checks out the revisions in `package.json` under
  `.nekori/api` and `.nekori/reader` and links the SDK from `.nekori/api/packages/api`.
  Build local API changes in that checkout with `npm run setup:api` from the plugin repository.
  `npm run dev:local-api` skips only the API Git revision and cleanliness check.
  For release builds, `npm run check:pins` verifies both revisions, the SDK link and build
  identity, and the reader artifact.
  `npm run test:webview` exercises the [Electron browser backend](docs/webview.md#validation).

## Git repository contents

Use this workspace directory as the repository root. Commit `packages/api/src`, tests,
build helpers, manifests, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, all five patches,
shared configuration (including `.npmrc`), README files, licenses and third-party notices.
Keep `packages/api/src/react-native/core-identity.ts`: it is generated during the build,
but also supplies the source identity used by type checking and the RN entry.

`.gitignore` excludes installed dependencies, `dist`, build output, caches, logs,
local environment files and machine-specific editor files. Keep `node_modules` and
`packages/api/dist` locally for package development; clone users recreate them with
the development commands above. Do not upload the directory
as a ZIP containing installed dependencies.

`.gitattributes` keeps source text on LF and preserves patch bytes unchanged because
the RN platform manifest records their SHA-256 hashes. The workspace uses [Apache-2.0](LICENSE);
incorporated third-party code retains its [notices](packages/api/THIRD_PARTY_NOTICES.md).
