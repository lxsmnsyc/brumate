---
id: batch-limit-nan
title: batch refuses a limit that is not a positive integer
status: done
spent: 58329
priority: could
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
  - packages/brumate/src/runtime/batch.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# batch refuses a limit that is not a positive integer

## Goal

`batch` with `limit: NaN` (or another value that is not a positive integer) throws a clear error when it is created, instead of hanging every call.

## Context

- Found: `Math.max(1, NaN)` is `NaN`, so `flush` calls `readMany([])` once and every call hangs.
- The default identity is JSON and lossy (`{a: undefined}` equals `{}`); the docs promise nothing about it. Say so in the doc comment.
- Found by invariants-server-services (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] A test that `limit: NaN`, `0`, `-1` and `1.5` throw at creation.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
