---
id: fix-call-load-rejection
title: A failed code load of a queued call leaves no unhandled rejection
status: todo
priority: should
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
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/update-order-gaps/calls
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/references.ts
  - packages/brumate/src/runtime/client/handlers.ts
  - packages/brumate/test/property/update-order-gaps/calls.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-update-order-gaps
    kind: hard
    why: its it.fails test pins the bug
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
