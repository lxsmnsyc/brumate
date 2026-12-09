---
id: scope-cleanup-order
title: Cleanups of a closing block run in the order of the markup on both paths
status: active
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

When a block closes, the cleanups of its components run in the order of the markup, whether the server rendered the block open or the browser opened it. `website/docs/effects.md` (the `$client` section) already says "in the order of the markup".

## Context

- Found by invariants-scope-lifetimes (seed 20261209): a boxed host with no rows starts closed, opens, then closes. The browser-opened block runs the cleanup of `box` then `top`; the server-rendered block runs `top` then `box`.
- Cause guess: `destroy` (`runtime/client/scopes.ts` about lines 60 and 71) walks `children` then `owned`, while the server-rendered path finds components through the DOM scan in `destroyNodes` (about line 153).
- The fresh review found a second break: both paths close rows before their parent (`in2,row2,...`) and run `top` after the rows. The fix covers rows and components.
- The docs are the contract (decided by the orchestrator on 2026-12-09, following the docs). Neither path follows them today, so check both against markup order.

## Acceptance

- [ ] The `it.fails` tests of the markup order in `test/property/scope-lifetimes/` is a passing `it`, and asserts markup order on both paths.
- [ ] The plain tests under `describe('the order of the cleanups today')` that pin the old orders are removed or changed to the markup order.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained.
- [ ] The todos gzip size is recorded (`pnpm bench --only brumate --scenario todos`).
- [ ] A patch changeset for `brumate`.

## Sizing

S: one ordering change in one runtime module, with the test already written.
