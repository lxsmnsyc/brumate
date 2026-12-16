---
id: scope-cleanup-order
title: Cleanups of a closing block run children first on both paths
status: done
spent: 412000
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
added: 2026-12-09
owns:
  - packages/brumate/src/runtime/client/scopes.ts
  - packages/brumate/test/property/scope-lifetimes/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes
    kind: hard
    why: its it.fails test pins the bug
---

# Cleanups of a closing block run in the order of the markup on both paths

## Goal

When a block closes, cleanups run children first: the cleanups of a component or row run after those of every component and block inside it, and siblings run in markup order (first to last, also after rows move). This holds whether the server rendered the block open or the browser opened it, and on every path that destroys a scope. Changed on 2026-12-16 by the maintainer, after comparing React (parent first), Svelte 5 (children first, siblings forward) and Solid (children first, reverse): brumate follows Svelte 5. `website/docs/effects.md:319` said "in the order of the markup" and changes to this rule.

## Context

- Found by invariants-scope-lifetimes (seed 20261209): a boxed host with no rows starts closed, opens, then closes. The browser-opened block runs the cleanup of `box` then `top`; the server-rendered block runs `top` then `box`.
- Cause guess: `destroy` (`runtime/client/scopes.ts` about lines 60 and 71) walks `children` then `owned`, while the server-rendered path finds components through the DOM scan in `destroyNodes` (about line 153).
- The fresh review found a second break: both paths close rows before their parent (`in2,row2,...`) and run `top` after the rows. The fix covers rows and components.
- The rule is the maintainer's (2026-12-16): children first, siblings in markup order. Update `website/docs/effects.md:319` to say so.

## Acceptance

- [ ] The `it.fails` tests of the markup order in `test/property/scope-lifetimes/` is a passing `it`, and asserts markup order on both paths.
- [ ] The plain tests under `describe('the order of the cleanups today')` that pin the old orders are removed or changed to the markup order.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained.
- [ ] The todos gzip size is recorded (`pnpm bench --only brumate --scenario todos`).
- [ ] A patch changeset for `brumate`.

## Sizing

S: one ordering change in one runtime module, with the test already written.
