---
id: invariants-block-machines
title: Model-based tests for the block state machines
status: done
spent: 381000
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
verify: pnpm --filter brumate test property/block-machines
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/block-machines/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check model-based helpers
---

# Model-based tests for the block state machines

## Goal

Write an explicit state machine for each block kind (`#if`, `#for`, `#await`, `#loading`, `#defer`, `#try` or their equivalents in the runtime) and test the runtime against it with fast-check model-based commands: every command sequence leaves the DOM, markers and scope table in the state the machine predicts, and no state is unreachable or stuck.

## Context

- Source: `packages/brumate/src/runtime/client/branches.ts`, `lists.ts`, `waits.ts` (934 lines), `blocks.ts`, `inserts.ts`, `insert.ts`, `async-effect.ts`; the state-machine scan of 2026-11-07 (devtools block state fixed in #490, memo skipped, vite flags a false positive).
- Existing guards: tests for each block in `test/resume.test.ts` and `test/async-effects.test.ts`; none checks transitions in random order.
- Commands: open, close, toggle during a pending wait, resolve, reject, resolve after close, refresh while pending, keyed reorder, remove and re-add the same key, swap during resume.
- A superseded wait must not apply (stale result), a closed block must not run a continuation, and a reject must show the error branch once.

## Acceptance

- [ ] `packages/brumate/test/property/block-machines/` has one model per block kind, with a table of states and transitions in the header comment.
- [ ] `pnpm --filter brumate test property/block-machines` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: several machines, but each is small; happy-dom for the DOM checks.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
