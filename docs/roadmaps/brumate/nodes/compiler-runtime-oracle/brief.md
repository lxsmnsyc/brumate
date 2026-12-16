---
id: compiler-runtime-oracle
title: Property tests that compiled code keeps the meaning of the source
status: done
spent: 560000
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
verify: pnpm --filter brumate test property/compiler-runtime
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/test/property/compiler-runtime/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-compiler-stages
    kind: hard
    why: reuses its source generator and covers the rows it left
---

# Property tests that compiled code keeps the meaning of the source

## Goal

Cover the inventory rows CMP-12 to CMP-16 of `nodes/invariants-inventory/inventory.md`: the rewrites of the compiler keep the meaning of the source (compound assignments, slot reads through a scope path and the other runtime meanings in those rows), checked by running the page, not by matching code text.

## Context

- Added on 2026-12-16 from the outcome and fresh review of invariants-compiler-stages, which covered the stage invariants and left these rows: a stage-level property would only match code text.
- Method: generate a page with the generator of `test/property/compiler-stages/sources.ts`, plus a script of state changes. Run it three ways and compare with a small model of the source's meaning: server render, server render then resume and events, and browser render then events. Reuse the page harness of `test/property/block-machines/harness.ts` (compiles multi-file pages and drives the loader) by import, not by copy. The fixed-page differential tests in `test/differential/` cover server against browser for a table of pages; this node adds generated pages.
- Read the outcomes of invariants-compiler-stages and invariants-block-machines first.

## Acceptance

- [ ] `packages/brumate/test/property/compiler-runtime/` holds the properties, each with a one-line statement and its CMP row.
- [ ] `pnpm --filter brumate test property/compiler-runtime` passes; the run at `FC_RUNS=2000` is in `outcome.md`.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md` as a proposed fix node.
- [ ] The `covered by` column of CMP-12 to CMP-16 names this node.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Notes for the worker

- A counterexample is not fixed here. Pin it with `it.fails` (seed and shrunk input in a comment) and list it in `outcome.md`.
- Do not change files under `packages/brumate/src`.
- Keep happy-dom run counts bounded; run the suite once with default `numRuns` and once with `FC_RUNS=2000`.
