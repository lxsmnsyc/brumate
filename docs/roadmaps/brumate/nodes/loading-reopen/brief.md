---
id: loading-reopen
title: A #loading block that opens while its memo loads or holds an error shows the fallback or the #catch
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
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/block-machines/loading
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/waits.ts
  - packages/brumate/src/runtime/client/branches.ts
  - packages/brumate/src/runtime/client/errors.ts
  - packages/brumate/test/property/block-machines/loading.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-block-machines
    kind: hard
    why: its it.fails test pins the bug
---

# A #loading block that opens while its memo loads or holds an error shows the fallback or the #catch

## Goal

A `#loading(memo)` block that opens or resets in the browser while its memo loads shows the fallback until the load settles, and one that opens while the memo holds an error opens and sends the error to the nearest `#try`, which shows its `#catch` body.

## Context

- Today, when the memo is pending, the block shows the stale body and no fallback, and later loads do not hide it either (counterexample `loading-reopen-pending`; also reset while pending). When the memo holds an error, the block does not open and the error goes to `onError` (counterexample `loading-reopen-error`).
- Contract: `website/docs/async-data.md` (the fallback shows while the named memo is pending) and `website/docs/effects.md` ("Each read of it throws, so the error goes to the nearest `#try` around the code that read it").
- Areas: `runtime/client/waits.ts`, `branches.ts`, `errors.ts`.
- Found by invariants-block-machines (2026-12-16); a fresh review reproduced it. Read that node's outcome for the input.
- Prove the bug first: the `it.fails` test fails as a plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.
- `client/**` and `boot.ts` are size-critical: report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) against a fresh base build. Budget 0.3 kB.

## Acceptance

- [ ] The `it.fails` tests `loading-reopen-pending`, `loading-reopen-error` and the reset-while-pending case are passing `it` tests, and the loading machine no longer skips those steps.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
