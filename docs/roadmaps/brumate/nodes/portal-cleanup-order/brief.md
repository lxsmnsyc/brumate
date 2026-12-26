---
id: portal-cleanup-order
title: Cleanups run children first through portals and held bodies
status: done
spent: 656496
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
risk: high
spike: false
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/src/runtime/client/scopes.ts
  - packages/brumate/test/property/scope-lifetimes/**
shared: []
reserves: []
provides: []
depends_on: []
---

# Cleanups run children first through portals and held bodies

## Goal

The rule "when a block closes, cleanups run children first, siblings in markup order" of `docs/decisions.md` (2026-12-16) holds for every scope that leaves the page, also when its markup is not in the closing range.

## Context

- Found by the review of the story pull request #554 (2026-12-26). The first case is a regression of `scope-cleanup-order` (3e4eed76); the others were wrong before in another way.
- `Box` and `Leaf` log their name in a `$client` cleanup.

| Case                                                                               | Want  | Base (`release/0.11`) | `feat/invariants` |
| ---------------------------------------------------------------------------------- | ----- | --------------------- | ----------------- |
| closing `#if` holds `<Box A>` with `#portal ('#a') { <Leaf P /> }` in its children | P A   | P A                   | A P               |
| closing `#if` holds a `#portal` with `<Box A><Box B><Leaf C /></Box></Box>`        | C B A | A B C                 | A B C             |
| the same `#portal`, its target changes                                             | C B A | A B C                 | B A C             |
| closing `#if` holds `<Leaf a/>`, `#portal { <Leaf p/> }`, `<Leaf c/>`              | a p c | p a c                 | a c p             |

- The content of a `#portal` takes the place in the markup where the block is written.
- Cause: `destroyNodes` ranks scopes by the markers it finds in the closing range. A scope with no marker there has no rank, and `destroy` skips the rule on held scopes (`held.t`) when it has ranks. Without ranks that rule covers one level only. The scope of the children of a component is linked to it only through `t`.
- Not tested yet, and also outside the range: parked rows of a windowed `#for`, and bodies that `#loading` holds. Check both.
- Two loops in the same functions are quadratic. `extra = [...extra, found]` in `destroyNodes` copies the array for each held scope (1.1 s for 40,000). `destroy` without ranks scans `scope.owned` once per member (352 ms for 20,000).
- Look for a simpler design before patching: one rule that orders by the tree of what holds what, with markup order for siblings only, may replace both the ranks and the special case. Client size counts.
- `destroyRange` is now a wrapper of one line with one caller.

## Acceptance

- [ ] The four cases give the wanted order, for a block that the server rendered open and for one that the browser opened. Each has a test that fails on the base of this node.
- [ ] A property over generated pages with nested components with children, `#portal`, `#if` and `#for` compares the order with an oracle worked out from the source, on close and on a change of portal target. Taking the sort of the members out of `destroy` makes it fail.
- [ ] Windowed rows and held `#loading` bodies follow the rule, or `outcome.md` says why not.
- [ ] Neither loop is quadratic: a measurement at 10,000 and 20,000 scopes shows it.
- [ ] The changeset `scope-cleanup-order.md` and `website/docs/effects.md` are true.
- [ ] `outcome.md` gives the gzip size of `todos` before and after.
