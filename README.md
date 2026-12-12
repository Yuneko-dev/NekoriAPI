# Nekori shared packages

Shared plugin code for Nekori clients. This is a private pnpm workspace, separate from the Android app.

- [@nekori/api](packages/api/README.md): canonical V3 source runtime, SDK, strict author validators, legacy-to-V3 adapters and optional RN bindings.
- [Patches](patches): the matching RN/Hermes dependency patches copied from the Android host.

## Development

Use Node 24 and pnpm 10.33.0. From this directory:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm check
```

The lockfile preserves the existing dependency versions. The optional React Native module surface
uses RN 0.87.0, React 19.2.8 and Hermes compiler 250829098.0.16. This workspace does not start an
Android, Windows or Electron host. Client-specific native capabilities are still injected.

## Consuming from Git

The repository is [Yuneko-dev/NekoriAPI](https://github.com/Yuneko-dev/NekoriAPI).
Consumers install the package subdirectory pinned to an immutable full commit SHA:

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

The Android host retains its own patched RN installation. Its five dependency patches and
pinned RN/Hermes versions must match [the platform manifest](packages/api/react-native-platform.json).
This package does not start an Android, Windows or Electron host or publish itself to npm.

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
the RN platform manifest records their SHA-256 hashes. The workspace uses Apache-2.0;
incorporated third-party code retains the notices under `packages/api`.
