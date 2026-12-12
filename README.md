# Nekori shared packages

Shared plugin code for Nekori clients. This is a private pnpm workspace, separate from the Android app.

- [@nekori/api](packages/api/README.md): SDK, validators, evaluator, legacy adapters and optional RN bindings.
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

## Android checkout

Keep sibling directories:

```text
src/
  nekori/
  nekori-others/
    packages/api/
```

Nekori's js-runtime consumes @nekori/api through a local link. Install/build this workspace first,
then install js-runtime in the app. Metro watches this package's source and uses the app's installed
React/React Native dependencies. Changes made here are picked up by the Android bundle task.
The Android app retains its own patches and lockfile so its native build remains explicit.

The current integration is local-only by request. App CI still needs a future checkout/package
provisioning step; a clean CI checkout of only the app cannot resolve the sibling link.
Package publication and Git repository initialization have not been performed.

## Git repository contents

Use this workspace directory as the repository root. Commit `packages/api/src`, tests,
build helpers, manifests, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, all five patches,
shared configuration (including `.npmrc`), README files, licenses and third-party notices.
Keep `packages/api/src/react-native/core-identity.ts`: it is generated during the build,
but also supplies the source identity used by type checking and the RN entry.

`.gitignore` excludes installed dependencies, `dist`, build output, caches, logs,
local environment files and machine-specific editor files. Leave `node_modules` and
`packages/api/dist` installed locally so the linked app can continue working; clone
users recreate them with the development commands above. Do not upload the directory
as a ZIP containing installed dependencies.

`.gitattributes` keeps source text on LF and preserves patch bytes unchanged because
the RN platform manifest records their SHA-256 hashes. The workspace uses Apache-2.0;
incorporated third-party code retains the notices under `packages/api`.
