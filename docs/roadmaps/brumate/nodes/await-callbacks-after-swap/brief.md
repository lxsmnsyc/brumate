---
id: await-callbacks-after-swap
title: $client callbacks of an awaiting component run after its body is in the page
status: done
spent: 116375
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: auto
land: direct
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/waits.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# $client callbacks of an awaiting component run after its body is in the page

## Goal

The `$client` callbacks and effects of a component waiting at `await $memo` run after its body is swapped into the page, and never for a body the block dropped.

## Context

- Doc: `website/docs/async-data.md` ~478 (effects and `$client` callbacks after the swap) and the `$client` text of `website/docs/effects.md` (~249).
- Found: the callback runs when its own memo settles, before the body is in the page, and also for a body the block dropped; it gets its `down` when the last memo settles. A callback that touches the DOM fails or writes to nodes that are not shown.
- After the fix, move the check into the `late` property (it does not check when `up` runs today). `loading-reopen` also owns `waits.ts`: land after it.
- Found by invariants-scope-lifetimes-await (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.
- Size: the file is in the client runtime. Report the todos gzip size with `pnpm bench --only brumate --scenario todos` (budget within 0.3 kB).

## Acceptance

- [ ] The two `it.fails` tests in `late.test.ts` are passing `it`, and the `late` property checks when callbacks run.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
