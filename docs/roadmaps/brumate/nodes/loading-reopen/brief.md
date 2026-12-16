---
id: loading-reopen
title: A #loading block that opens while its memo loads or holds an error shows the fallback or the #catch
status: done
spent: 468000
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: commit
land: direct
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/waits.ts
  - packages/brumate/src/runtime/client/branches.ts
  - packages/brumate/src/runtime/client/errors.ts
shared: []
reserves: []
provides: []
depends_on: []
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

- Widened 2026-12-16: invariants-scope-lifetimes-await found the same one-shot wait from another trigger. `countLoads` (`waits.ts` ~695) counts the promise the browser render reads once and never follows a newer load of the memo, so a browser-rendered `#loading` body follows the first load, not the latest (`website/docs/async-data.md` ~240: only the latest run is written). Pins 1a-1c in `property/scope-lifetimes/body.test.ts`: the empty body shows while a newer load is pending; the fallback stays after the latest settles first; a replaced first load that rejects reaches `onError`. The fix must also drop the `canRun` rule of `bump` in `body.test.ts`.

## Acceptance

- [ ] The `it.fails` tests `loading-reopen-pending`, `loading-reopen-error` and the reset-while-pending case are passing `it` tests, and the loading machine no longer skips those steps.
- [ ] Pins 1a-1c in `body.test.ts` are passing `it` tests and the `canRun` rule of `bump` is gone.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
