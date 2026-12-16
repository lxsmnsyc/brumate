---
id: invariants-update-order-gaps
title: Property tests for code loads, spread props, gates and memo errors in a pass
status: done
spent: 540000
priority: must
type: feature
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/update-order-gaps
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/test/property/update-order-gaps/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-update-order
    kind: hard
    why: its outcome lists the rows left uncovered
---


# Property tests for code loads, spread props, gates and memo errors in a pass

## Goal

Generated tests for the update-order rows that only examples cover today: ORD-14 (parallel code loads, handler order, code loaded once), ORD-18 (spread props), ORD-19 (`$gate`), ORD-20 (errors in memos during a pass) and BLK-16.

## Context

- The review of invariants-update-order (2026-12-16) found these rows real user paths with thin or no cover: ORD-14 has 2 tests in `call-now.test.ts`, ORD-18 and BLK-16 none, ORD-19 and ORD-20 partial (`module-signals.test.ts`, `async-effects.test.ts`, `pending-read.test.ts`).
- Reuse the page loader of `property/update-order/support.ts` and the harness of `property/block-machines` by import. Oracles come from `docs/decisions.md` (memo errors held as values, `$gate`, code loading), not the code.
- Pin each counterexample with `it.fails` and list it in `outcome.md` as a proposed fix node; a security weakness goes only in the final reply.
- Prove each property catches a mutation of the runtime, then restore it.

## Acceptance

- [ ] Properties for ORD-14, ORD-18, ORD-19, ORD-20 and BLK-16, each with a one-line invariant; `covered by` updated in `inventory.md`.
- [ ] The folder passes at the default run count in under 60 s.
- [ ] Each failure found is pinned with `it.fails` and listed in `outcome.md`.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
