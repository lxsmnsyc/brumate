---
id: nested-windowed-for
title: A windowed list inside a row of a windowed list compiles
status: done
spent: 231698
priority: should
type: fix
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
verify: pnpm --filter brumate test resume
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/test/**
  - .changeset/**
  - packages/brumate/src/codegen/client.ts
  - packages/brumate/src/codegen/markup.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: it changes the same windowed list code and its tests
---

# A windowed list inside a row of a windowed list compiles

## Goal

A `#for … window(…)` inside a row of another `#for … window(…)` compiles, and both lists scroll, update and close as they do alone.

## Context

- Found by the review of `portal-cleanup-order` (2026-12-26). The build fails with `Duplicated export 'w0'`, also on `release/0.11`.
- `codegen/client.ts:1790` writes `export function w<anchor>` and `codegen/markup.ts` (3940, 4141) names it as `#w<anchor>`. The number of an anchor starts again in each scope, so two lists in different scopes of one component get the same name. Check two windowed lists in two `#if` blocks of one component too: they may fail in the same way.
- `origin/main` has the same code.
- The name is in the HTML, so check who else reads it: the page format docs, the dev tools, prerendered pages.

## Acceptance

- [ ] Tests compile and resume a nested pair, and two windowed lists in sibling blocks. They fail on the base.
- [ ] The names of a page with one windowed list do not change, or `outcome.md` says why.
- [ ] A changeset (patch).
