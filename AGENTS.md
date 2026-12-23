# AGENTS.md

## Commands

- `npm ci --ignore-scripts`: install. There is no build step: Orca transpiles the sources when it loads them.
- `orca plugin types . && npm run typecheck`: the first part writes Orca's typings to `.orca/types/`, which typecheck and lint need.
- `npm run lint`: Oxlint.
- `orca plugin validate .`, `orca plugin check .` and `orca plugin test .`: the manifest, the panel scenarios in `src/panel.check.ts` and the tests.
- `orca plugin dev load .`: loads this folder into Orca as a development plugin.

Before you push, run all but the last. CI runs the same, `reuse lint` and the shared gates (`ci.yml`).

## Code

- The manifest declares only the capabilities a feature uses. Give the reason for a new one in the pull request.
- Each workflow job gets the least `permissions` it needs.

## Tests

- Do not add tests by default. Add one only when a silent failure would be costly, nothing else catches it, it fails with the change reverted, its expected values are hardcoded, and it runs at the layer that owns the behavior ([Testing](https://github.com/LandinHaus/handbook/blob/main/docs/testing.md#when-to-add-a-test)).
- Never test copy, CSS classes, constants, third-party libraries, private state, timing or call counts.
- Add a new file to `files` in the tsconfig of its layer. Nothing fails when a test file is missing there, and nothing typechecks it.

## Releases

- release-please writes the version, the changelog and the tag from the pull request titles. Never change them by hand.
- `RELEASE_APP_PRIVATE_KEY` is a secret of the environment `release` only, which runs on `main` only. Never add it as a repository or organization secret: a workflow on any branch could then read it. [Setup](https://github.com/LandinHaus/workflows/blob/main/docs/ci-conventions.md#checklist-for-a-new-public-repository).
