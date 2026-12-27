---
id: for-else-cleanup
title: The fallback of a for block runs its cleanups when rows arrive
status: done
spent: 275257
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
size: S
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
  - packages/brumate/src/runtime/client/lists.ts
  - packages/brumate/test/property/scope-lifetimes/**
shared: []
reserves: []
provides: []
depends_on:
  - on: portal-cleanup-order
    kind: hard
    why: uses its destroy order and edits the same tests
---

# The fallback of a for block runs its cleanups when rows arrive

## Goal

A component in the `#else` of a `#for` is destroyed, with its cleanups, at the moment rows replace the fallback.

## Context

- Found by the review of the story pull request #554 (2026-12-26). The bug is also on `release/0.11`, so it is older than this story.
- `runtime/client/lists.ts:159-164` removes the nodes of the fallback with `removeChild` and calls `disposeKinds`, which does not reach components: they have an owner and no parent.
- With `#for (...) {...} #else { <Leaf name="E" /> }`, a fallback that the server rendered never ran the cleanup of `E`. One that the browser rendered ran it late, when an outer `#if` closed, and once per time it was shown (`["E","E"]`).
- Check the other blocks with a fallback (`#client`, `#loading`, `#offscreen`, `#try`) for the same gap.

## Acceptance

- [ ] The cleanup of `E` runs once, when rows arrive, for a server and a browser fallback. The tests fail on the base.
- [ ] No scope of the fallback stays in `scopes` after the rows arrive.
- [ ] `inventory.md` has a row for the rule with its test.
- [ ] A changeset (patch).
