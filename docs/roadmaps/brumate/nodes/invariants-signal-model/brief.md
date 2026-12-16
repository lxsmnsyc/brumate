---
id: invariants-signal-model
title: Exhaustive model of the signal graph and the update order
status: done
spent: 490000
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
verify: pnpm --filter brumate test property/signal-model
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/signal-model/**
  - docs/roadmaps/brumate/nodes/invariants-signal-model/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: conformance checks use the fast-check helpers
---

# Exhaustive model of the signal graph and the update order

## Goal

Write a small formal model of the compile-time signal graph and the update order, check it exhaustively for all graphs up to a bound, and check that the runtime matches the model on the same graphs. The model proves: updates are glitch-free, run each node at most once per pass, terminate, and reach the same state whatever the order of independent writes in a batch.

## Context

- Source: `packages/brumate/src/graph.ts` and `plan.ts` (the graph built at compile time), `runtime/client/updates.ts` (the update tables), proposal #152, the diamond case in #546.
- Tool choice: TLC is not installed (`which tlc` finds nothing) and no Java toolchain is a dependency of the repo. Write the model as a TypeScript exhaustive search in `test/property/signal-model/` (enumerate every DAG of up to 5 nodes and every write sequence of up to 4 writes, with and without batch, with symmetry reduction), and add a `model.md` that states the invariants in TLA+ notation, so the maintainer can port it. Use TLA+ only if the maintainer later asks for it.
- The model covers only state, memos and effects with static dependencies. Dynamic reads, async effects and blocks stay with `invariants-update-order` and `invariants-block-machines`.
- Conformance: for each enumerated graph that fits the budget, compile it to a `.brm` page, run the writes in the client runtime and compare the order and count of runs with the model. A mismatch is a counterexample of the code or of the model; decide which, by reading `updates.ts`.

## Acceptance

- [ ] The exhaustive check runs under 60 seconds in `pnpm --filter brumate test property/signal-model` and passes.
- [ ] `model.md` states each invariant, the bound, and what the bound does not cover.
- [ ] Each mismatch between model and runtime is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: a bounded enumerator and a conformance driver; the model itself is small.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
