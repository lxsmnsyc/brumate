---
id: portal-moves-children
title: A portal that moves keeps the current values of its children
status: done
spent: 625077
priority: should
type: fix
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/test/**
  - .changeset/**
  - packages/brumate/src/runtime/client/page.ts
  - packages/brumate/src/runtime/client/children.ts
shared:
  - packages/brumate/src/runtime/client/scopes.ts
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: its property tests hold the pins, and it changes the same code
---

# A portal that moves keeps the current values of its children

## Goal

When the target of a `#portal` changes, its content arrives once in the new target, with current values.

## Context

Found by the tests of `portal-cleanup-order` (2026-12-26). `release/0.11` had both before that node.

- In a block that the browser opened, moving a portal that shows `children` renders them with the values from when the block opened, until the next change. Seen with a `$signal` value and with an `#if`.
- A `#portal` in the children of a component that has its own `#portal` is added again on each move. Closing the block removes all copies.
- From reading the code only: a partial navigation adds just the route slot, so a server-rendered `#portal` without a target would not arrive in the page. Prove it or drop it.

## Acceptance

- [ ] The `it.fails` pins of the first two cases in `test/property/scope-lifetimes/` are plain tests, and the filter that keeps them out of the property is gone.
- [ ] The third case has a test, or `outcome.md` shows that it does not happen.
- [ ] A changeset (patch), and the gzip size of `todos` in `outcome.md`.
