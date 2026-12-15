---
id: invariants-template-markers
title: Property tests for cloned template markers and walks
status: done
spent: 610000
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
verify: pnpm --filter brumate test property/template-markers
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/template-markers/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers and the source generator
---

# Property tests for cloned template markers and walks

## Goal

Test as properties that the markers and walks of cloned templates stay consistent: for any generated markup tree, the compiler's cloned template, its walk (paths to anchors, inserts and blocks) and the server's HTML for the same markup index the same nodes, so a cloned render and a resumed render find every anchor, and `findComment` and `findElement` return the node the compiler meant.

## Context

- Source: `packages/brumate/src/codegen/template.ts` (1.2k lines), `codegen/markup.ts` (4.2k), `codegen/render.ts`, `runtime/client/templates.ts`, `blocks.ts` (marker index, `MutationObserver`), `inserts.ts`, `search.ts`; the page format in `website/docs/page-format.md`; roadmap nodes `fixed-walks` and `clone-remaining-bodies`.
- Existing guards: `test/clone-bodies.test.ts`, `test/template.test.ts`, `test/render/*.brm` snapshots, `test/differential/`.
- Method: generate markup trees (nested elements, text next to inserts, adjacent inserts, empty text, whitespace, `#if` and `#for` at the start and end of a parent, void and raw-text elements, `<table>`-like parsing traps, attributes with insert and static parts). Compare: the browser-rendered DOM, the server HTML parsed by happy-dom, and the resumed DOM must be equal; each anchor path must resolve to one node of the expected kind; the browser HTML parser must not move or merge the markers (text-node merging, implied `<tbody>`).
- Note for `simplify`: this is the guard for any cut in `codegen/template.ts` and `markup.ts`.

## Acceptance

- [ ] `packages/brumate/test/property/template-markers/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/template-markers` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: a markup generator and three-way comparison; the parser traps need care.

## Notes for the worker

- happy-dom parses differently from Chrome in some cases. List each such case in `outcome.md` and suggest an e2e check in place of a property test.
- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
