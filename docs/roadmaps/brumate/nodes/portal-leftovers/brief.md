---
id: portal-leftovers
title: Portals and heads in children leave nothing behind
status: done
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
added: 2026-12-27
spent: 710798
owns:
  - packages/brumate/src/runtime/client/**
  - packages/brumate/src/runtime/client-routes.ts
  - packages/brumate/src/runtime/navigate.ts
  - packages/brumate/src/codegen/**
  - packages/brumate/test/**
  - website/docs/page-format.md
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: portal-moves-children
    kind: hard
    why: changes the same code
  - on: open-close-one-task
    kind: hard
    why: changes the same client runtime files
---

# Portals and heads in children leave nothing behind

## Goal

Content that a `#portal` or a `#head` put outside its place goes when its owner goes, once, and children always show current values.

## Context

Found by the review of `portal-moves-children` (2026-12-27). Each one was tested on `release/0.11` before that node and on its branch, with the same result.

1. `Host` has `#if (open) { {children} }` with `open` true on the server, and `<Host>#portal { <i>p</i> }</Host>`. The count of `<i>` over close, open, close is 1, 2, 1. It should be 0, 1, 0. A block that the browser opened works, for a portal without a target (see case 6).
2. Client navigation away from a route with `#portal (target)`, where the target is in a layout that stays, leaves the content in the target. A second visit adds another copy.
3. A component with `#portal (other ? '#b' : '#a') { {children} }` and `#head { <meta> }` in the children adds one more `<meta>` on each move.
4. A `#template` that a handler renders keeps old values in its children: `view = row()` with `#template row() { <Host><b>{count}</b></Host> }`. Open, add one, close and open again shows 0, not 1.

5. After a client navigation that keeps a layout, the content of a `#portal` in the fallback of a streamed block does not reach the page (found by `streamed-fallback-cleanup`, before `portal-moves-children`, which may have fixed it). Test it, and fix it if it is still there.

6. The same `Host` with `open` false at the start, driven by the parent, and a portal with a target: `<Host open=(a)>#portal ("body") { <i>p</i> }</Host>`. The count of `<i>` over open, close, open, close is 1, 1, 2, 2. It should be 1, 0, 1, 0. It happens with waits between the clicks, so it is not the case that `open-close-one-task` fixed: the portal belongs to the parent, which stays. The same with `#head`, or with a portal without a target, is clean. This is the most common of the six, so do it first.

Do these six and no more.

## Acceptance

- [ ] A test for each case fails before the fix and passes after it. Cases 1 and 6 are tested with and without a target. Case 1 is tested for a block from the server and from the browser.
- [ ] The scope lifetime properties make pages with cases 1, 3 and 6, or `outcome.md` says why they cannot.
- [ ] A changeset (patch), and the gzip size of `todos` in `outcome.md`.
