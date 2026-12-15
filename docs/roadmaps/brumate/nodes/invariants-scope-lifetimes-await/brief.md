---
id: invariants-scope-lifetimes-await
title: Scope lifetime properties for await, loading and context
status: done
spent: 790000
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
verify: pnpm --filter brumate test property/scope-lifetimes
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/test/property/scope-lifetimes/**
shared: []
reserves: []
provides: []
depends_on:
  - on: scope-cleanup-order
    kind: hard
    why: edits the same test folder; builds on its fixed order
---

# Scope lifetime properties for await, loading and context

## Goal

Extend the scope lifetime properties of invariants-scope-lifetimes to `#loading`/`#await` bodies and context providers: cleanups run once, a late load writes nothing, and no runtime table keeps a key of a gone scope.

## Context

- Proposed by invariants-scope-lifetimes (its outcome, "Proposed follow-up node"). Extend its `pages.ts` with a host that has `#loading`/`#await` bodies and `createContext`/`$setContext` providers.
- Inputs: a body closed while its memo loads, then reopened; a body whose load settles after its scope is gone; a context provider in a closing `#if` with a reader in a `#for` row.
- Expected: the cleanups run once, the late load writes nothing, `memoControllers`, `loads`, `loadingSlots`, `timers` and `waiters` hold no key of a gone scope, and a reader finds no value of a closed provider.

## Acceptance

- [ ] The new properties are in `packages/brumate/test/property/scope-lifetimes/`, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/scope-lifetimes` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: async bodies and context added to an existing model.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
