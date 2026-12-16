---
id: fix-call-load-rejection
title: A failed code load of a queued call leaves no unhandled rejection
status: done
spent: 70690
priority: should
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
  - packages/brumate/src/runtime/client/references.ts
  - packages/brumate/src/runtime/client/handlers.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# A failed code load of a queued call leaves no unhandled rejection

## Goal

When the code of a call fails to load while an earlier call is still waiting, the browser fires no `unhandledrejection`; the caller still gets the rejection.

## Context

- Input: two calls; the first module answers after 8 ms, the second fails at once. Found: `loaded` rejects with no handler until the earlier call starts, so the browser fires `unhandledrejection`. The dev dock reports it (`runtime/devtools.ts` ~915), and error reporters in production see it.
- Fix: `loaded.catch(() => {})` where `loaded` is made in `references.ts` `call`; check the same shape in `handlers.ts` (it attaches handlers only when `TRACE` is on).
- The `PromiseRejectionHandledWarning` lines in passing runs of `calls.test.ts` stop after the fix.
- Found by invariants-update-order-gaps (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test in `property/update-order-gaps/calls.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The `it.fails` pin is a passing `it`, and `calls.test.ts` prints no rejection warnings.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
