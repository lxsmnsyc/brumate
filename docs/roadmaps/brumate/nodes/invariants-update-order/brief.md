---
id: invariants-update-order
title: Property tests for update order and glitch-free memos
status: done
spent: 360000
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
verify: pnpm --filter brumate test property/update-order
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/update-order/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers and the source generator
---

# Property tests for update order and glitch-free memos

## Goal

State and test as properties, against the client runtime, the invariants of the update order: every memo and effect runs after every dependency it reads has settled in the same pass, runs at most once per pass, and sees a consistent snapshot (no glitch on a diamond), and the result equals a from-scratch evaluation.

## Context

- Source: proposal #152 (ordered updates), the diamond case documented in #546, `packages/brumate/src/runtime/client/updates.ts` (slots, memos, effects, the updates a write runs), `batch.ts`, `references.ts`, `async-effect.ts`, `waits.ts`.
- Existing guards: `test/client-order.test.ts`, `test/batch.test.ts`, `test/async-effects.test.ts`. Do not redo them; extend with generated graphs.
- Method: generate a random acyclic graph of state, memos and effects as a `.brm` page (generator from `property-harness`), run a random sequence of writes in and out of `batch`, and compare against an oracle that recomputes every node from the current state in topological order. Check pass counts, the order of effects, and that no read sees a half-updated state.
- Also cover: a write inside an effect, cross-component props (the glitch confirmed in the 2026-11 notes), cleanup before rerun, and server memos against browser memos on the same inputs.
- The formal model in `invariants-signal-model` covers the same graph abstractly. The two nodes do not wait for each other; the model's outcome cites this node's tests.

## Acceptance

- [ ] `packages/brumate/test/property/update-order/` holds the properties above, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/update-order` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: a generator for graphs plus an oracle; the client runtime is the largest module (updates.ts is 1.2k lines).

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
