---
id: property-timing-flakes
title: Property tests wait for a condition, not for a fixed time
status: done
spent: 405671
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
verify: pnpm --filter brumate test property
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/test/property/**
shared: []
reserves: []
provides: []
depends_on:
  - on: remove-tree-changes
    kind: hard
    why: its review measured the flake, and it edits the same test folder
---

# Property tests wait for a condition, not for a fixed time

## Goal

The property tests pass on a loaded machine, so a failure in the simplify story means a broken invariant.

## Context

- Measured on 229a038e by the review of remove-tree-changes (2026-12-26): `test/property/scope-lifetimes/late.test.ts`, 12 copies at once for 3 rounds, failed 27 of 36 runs, with `up and down of 1: expected 1 to be +0` or `waiters: expected +0 to be N`. Alone, 15 of 15 runs passed.
- `scope-lifetimes/context.test.ts` ("leaves no scope of a component that the browser rendered") fails under load on the base too. `scope-lifetimes-gaps/page-leave.test.ts` and `update-order-gaps/spread.test.ts` failed once each on a loaded machine with timing errors (no modules loaded yet, a click not applied after 50 ms), and pass alone.
- Untested guess of the reviewer: `settle()` waits about 6 ms when the expected text does not change, which is too short under load. Prove the cause first with the root-cause skill. If the cause is a race in the runtime and not in the test, do not hide it: keep a failing test and report it.
- Do not raise a fixed sleep. Wait for the observable condition, with a deadline. A wait for "nothing happens" needs a signal that the work is over, such as an empty queue.

## Acceptance

- [ ] `outcome.md` states the cause with evidence, for each of the four files.
- [ ] 12 copies at once for 3 rounds pass 36 of 36 for each of the four files. `outcome.md` has the counts before and after.
- [ ] Each changed test still fails when the invariant is broken, shown by a temporary change in `src`.
- [ ] No file under `packages/*/src` changes, and the property suite does not take more than 10% longer.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
