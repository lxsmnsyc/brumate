---
id: invariants-server-services
title: Property tests for batch, cache and rate limit
status: done
spent: 470000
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
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/server-services
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/test/property/server-services/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers
---

# Property tests for batch, cache and rate limit

## Goal

Test the invariants SVC-01 to SVC-03 of `nodes/invariants-inventory/inventory.md`: a batched read returns each key's value whatever the order and count of keys, calls with the same arguments share a run and `revalidate` drops only results of its tag, and the rate limiter never allows more than its limit in a window.

## Context

- Source: `runtime/batch.ts`, `runtime/cache.ts`, `runtime/rate-limit.ts`.
- Existing guards: `test/rate-limit.test.ts`.
- Method: generated key lists, call sequences and request times (fake timers) against a reference model.
- Added on 2026-12-09 from the gaps of invariants-inventory.

## Acceptance

- [ ] `packages/brumate/test/property/server-services/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/server-services` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

S: three small modules with plain property tests.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
