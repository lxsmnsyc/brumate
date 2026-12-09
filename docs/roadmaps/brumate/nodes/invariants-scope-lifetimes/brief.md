---
id: invariants-scope-lifetimes
title: Property tests for scopes and cleanups that end with their block
status: active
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
owns:
  - packages/brumate/test/property/scope-lifetimes/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers and the source generator
---

# Property tests for scopes and cleanups that end with their block

## Goal

Test as properties the lifetime invariants of scopes: a closed `#if`, `#for` row, `#await`/`#loading` body or component destroys its scopes and runs every cleanup exactly once, in reverse order of creation; a reopened block makes fresh scopes; and nothing a closed scope owns (slots, effects, listeners, marker records, context entries) stays reachable.

## Context

- Source: `packages/brumate/src/runtime/client/scopes.ts`, `components.ts`, `branches.ts`, `lists.ts`, `context.ts`, `children.ts`, `state.ts`; decisions on Svelte/Solid semantics (closed blocks destroy components and run cleanups, whoever rendered the page).
- Existing guards: `test/scope-ids.test.ts` (ID table). No test drives random open and close sequences.
- Method: a model of the live scope tree (a plain TypeScript tree updated by the same random operations: toggle, push, remove, reorder rows, nested blocks, components with effect cleanups). After each step compare the model with the DOM and with the runtime's `scopes`, `elements` and `comments` maps from `state.ts`: same live set, no leak, cleanup counts equal. Run each sequence on a server-rendered page and on a browser-rendered one.
- Include scope IDs: no two live scopes share an ID, IDs of a later render with `base` never collide.

## Acceptance

- [ ] `packages/brumate/test/property/scope-lifetimes/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/scope-lifetimes` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: a tree model and random operation sequences; many runtime modules involved.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
