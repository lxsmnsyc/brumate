---
id: for-repeated-key-update
title: A keyed #for with repeated keys keeps one row per occurrence on update
status: todo
priority: must
type: fix
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/block-machines/for
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/lists.ts
  - website/docs/control-flow.md
  - packages/brumate/test/property/block-machines/for.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-block-machines
    kind: hard
    why: its it.fails test pins the bug
---


# A keyed #for with repeated keys keeps one row per occurrence on update

## Goal

A keyed `#for` follows Solid's `mapArray` for repeated keys: every occurrence of a key gets its own row, an update reuses the previous rows of a repeated key in order (the first old copy goes to the first new copy), old copies left over close and run their cleanups, and no warning or error is raised. The maintainer chose Solid's rule on 2026-12-16.

## Context

- Found by invariants-block-machines (2026-12-16). First renders with repeated keys are correct on both paths; updates are not. The `previous` map in `list` (`runtime/client/lists.ts`) keeps one old row per key, so extra rows pile up or stay: `[0,0]` applied again gives 3 rows (expected 2), `[1,1]` then `[1,1,1]` gives 4 (expected 3), `[1,1,1]` then `[1,1]` gives 4 (expected 2), `[0,0]` then `[0]` gives 2 (expected 1).
- Reference: Solid v1.9.3 `packages/solid/src/reactive/array.ts` `mapArray`, which chains repeated items with `newIndicesNext` and disposes old copies whose chain is used up.
- Cleanups of closing rows run children first, siblings in markup order (scope-cleanup-order, decided 2026-12-16).
- Add one sentence to `website/docs/control-flow.md` next to the `by` key line (about line 65): a repeated key gets one row per occurrence, matched to the old rows in order.
- Prove the bug first: the `it.fails` tests (fixed case and property) in `test/property/block-machines/for.test.ts` fail as plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.
- `client/**` is size-critical: report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) against a fresh base build. Budget 0.3 kB. Repeated keys are rare; the common path must not get slower.

## Acceptance

- [ ] The repeated-key `it.fails` tests in `test/property/block-machines/for.test.ts` are passing `it` tests, on the server-rendered and the browser-rendered path.
- [ ] `website/docs/control-flow.md` states the rule in one sentence.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
