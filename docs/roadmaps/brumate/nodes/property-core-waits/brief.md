---
id: property-core-waits
title: Property tests wait for the core to start and for late work
status: done
spent: 447938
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
size: M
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
  - on: property-timing-flakes
    kind: hard
    why: uses its idle() helper and edits the same folder
---

# Property tests wait for the core to start and for late work

## Goal

Every property test passes when the core or the code of a component loads late, and each failure that a late start causes is known to be a test that waits too little or a bug in the runtime.

## Context

- Found by the review of property-timing-flakes (2026-12-26). With a temporary 100 ms delay in `importCore` (`src/runtime/boot.ts`), 13 more property files fail: `block-machines/{for,if,loading,offscreen,try}`, `resume-roundtrip/resume-dom`, `scope-lifetimes/{body,lifetimes}`, `scope-lifetimes-gaps/promise-prop`, `signal-model/conformance`, `stores-navigation/search-params`, `template-markers/insert-html`, `update-order-gaps/memo-errors`.
- The review did not classify them. Most look like a check that runs before the core starts. A runtime bug is not ruled out. Start with `try`: it shows "caught:Error: The page could not rend…" where it expects "caught:Error: bad-1".
- Fixed waits most likely to flake: `template-markers/insert-html.test.ts:47` (50 ms for the core), `scope-lifetimes-gaps/promise-prop.test.ts:104` and `:115-117`, `block-machines/loading.test.ts:370` (30 ms), `resume-roundtrip/resume-dom.test.ts:120-145` (unchanged for 4 x 5 ms).
- Not a problem, leave them: `browser-made`, `children-ready` and `context-repair` in `scope-lifetimes-gaps`. They fail only with a delay on the code load, because their fake loaders resolve in microtasks and the tests count turns.
- Two nits of the last review of `idle()` belong here. In `support/idle.test.ts` the two tests with a 200 ms limit import the runtime modules inside the limit, so a cold import on a slow machine fails them: import `state.ts`, `code.ts`, `handlers.ts` and `updates.ts` before the call. The comment on `idle()` must also say that one event can run two handlers (an element inside another), and only the last one is waited for.
- Use `idle()` in `test/property/support/idle.ts`. No longer sleeps. Classify each failure before you change its test. A runtime bug gets an `it.fails` test and a report, not a changed wait.

## Acceptance

- [ ] `outcome.md` has a table: each of the 13 files, its cause with evidence, and what changed.
- [ ] The property suite passes with the delay in `importCore`, except pinned bugs, and passes without it.
- [ ] Each changed test still fails when its invariant is broken, shown by a temporary change in `src`.
- [ ] No file under `packages/*/src` changes, and the property suite does not take more than 10% longer.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
