# NekoriAPI contributor guidance

## Before changing code

- Read the root README and the relevant package docs. Verify behavior in source and tests. Trace each
  affected caller through the runtime to its state owner and the consuming host. Check the public
  allowlist, adapters, fixtures, generated identity and installed package when changing a contract.
- Identify what the user asked to change and what must keep working. Check cancellation, concurrent
  writes, failed commits, reloads and data isolation where applicable. Explain consequences before
  changing observable behavior beyond the request. Leave unrelated code and user edits alone.
- Apply DRY, KISS and YAGNI. Look for an existing operation or helper first. Fix the behavior once
  in the layer that owns it. Choose the smallest complete change. Avoid duplicate host logic,
  speculative abstractions, optional features, dependencies and unrelated cleanup.

## Settings and verification

- SettingsState owns V3 overrides, workflow lifetimes and activation identity. Reset removes saved
  overrides. Writing each current default would mask future plugin defaults. Preserve other workflows,
  arbitrary plugin storage and WebStorage. Legacy settings share raw storage, so delete only declared
  keys. Publish changes through the existing journal after acknowledgement.
- Keep host operations off plugin handles. Update the contract docs and focused behavior tests together.
  Run the README build, checks and tests, then verify the installed package in affected hosts.
  Report what ran and any gaps. Keep local snapshots out of committed pins. Never push without permission.
