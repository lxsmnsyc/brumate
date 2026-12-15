---
id: fix-settle-reentrancy
title: A memo read inside a pass runs once with every input settled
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
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/update-order property/signal-model
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/updates.ts
  - packages/brumate/test/property/update-order/**
  - packages/brumate/test/property/signal-model/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-update-order
    kind: hard
    why: its it.fails tests pin the bug
---


# A memo read inside a pass runs once with every input settled

## Goal

A handler, an effect or a memo that reads a memo after a write sees every memo of the pass computed once, in rank order, with settled inputs. `docs/decisions.md` (effects see every new memo value) and proposal #152 (a memo of a signal and a memo of that signal computes once) hold for reads inside a pass.

## Context

- Cause, from the review of invariants-update-order (2026-12-16): `settle` (`runtime/client/updates.ts` ~874) deletes the scope from `dirty` and walks ranks. A memo that computes and writes makes `queue` (~995) put the scope back in `dirty`. While the next memo computes it calls `get` (~46), which calls `settle` again (`dirty.size > 0 && !draining`). The inner `settle` skips the memo already taken from its bucket and computes a later memo with its old value.
- Input: `m0 = s0`, `m1 = m0`, `m2 = m0 + m1`; a handler writes `s0`, then reads `m2`. Found: `m2` runs twice, first with `m1` old. A body that throws on an inconsistent pair aborts the update. Final values are right.
- Likely fix: a per-scope guard so `get` does not settle a scope that is being settled (`let settling: Scope | undefined`, checked in `get`). A single boolean would also block a child memo from settling its parent scope. Compare with Solid (the design reference): a read of a stale memo brings it and its upstream up to date first.
- Size: `updates.ts` is in the todos bundle. Report the gzip size with `pnpm bench --only brumate --scenario todos` (budget within 0.3 kB).
- Prove the bug first: the `it.fails` tests (the driver pin in `property/signal-model`, the two pins in `property/update-order/graph.test.ts`, and the `FC_WIDE` seed pin) fail as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] Every `it.fails` for this bug is a passing `it`.
- [ ] `graph.test.ts` no longer passes `flat: true`, and the `FC_WIDE` property runs by default.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is reported and within budget.
- [ ] A patch changeset for `brumate`.
