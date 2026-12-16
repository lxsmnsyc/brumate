---
id: invariants-stores-navigation
title: Property and model tests for stores, guesses, search params and navigation
status: done
spent: 695000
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
verify: pnpm --filter brumate test property/stores-navigation
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/test/property/stores-navigation/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers
---

# Property and model tests for stores, guesses, search params and navigation

## Goal

Test the invariants STO-01 to STO-04, RES-10, NAV-01 and NAV-02 of `nodes/invariants-inventory/inventory.md`: one value per send for store readers, store identity kept while its value changes, `$optimistic` puts back the source value when the last call ends or the source changes (a guess made with no call out stays until a later call ends, per `docs/decisions.md`), `$searchParam` follows the URL, client navigation keeps shared layouts and a newer visit is never undone by an older one, and head elements compare by URL or component.

## Context

- Source: `runtime/store.ts`, `runtime/guesses.ts`, `runtime/client/search.ts`, `runtime/client/updates.ts` (`memo`), `runtime/navigate.ts` (line numbers in the inventory).
- Existing guards: `test/stores/`, `test/navigate.test.ts`. `simplify-runtime-rest` cuts in these files, so this is its safety net.
- Method: fast-check model-based commands (sends, calls that end in any order, URL changes, overlapping visits with generated delays) against a small model.
- Added on 2026-12-09 from the gaps of invariants-inventory.

## Acceptance

- [ ] `packages/brumate/test/property/stores-navigation/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/stores-navigation` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: model-based tests over four small modules and one large one.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
