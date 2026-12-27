---
id: ui-reopen-max-height
title: A popover reopened while it leaves still follows its trigger
status: done
spent: 187480
priority: must
type: fix
story: browser-support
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
verify: pnpm --filter @brumate/ui test position
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/ui/src/position.ts
  - packages/ui/src/Popover.brm
  - packages/ui/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: ui-keep-style-loop
    kind: hard
    why: edits the same function
---

# A popover reopened while it leaves still follows its trigger

## Goal

A popover that opens again on the element of its last opening sizes itself as it did the first time.

## Context

- Found by the review of ui-keep-style-loop (2026-12-26), on the base too, in Chrome 111 and 159. The first call of `fit()` in `packages/ui/src/position.ts` reads the inline `max-height` to see whether the author set one (`capped`). After `stop()` and a new `followTrigger` on the same element, it finds the value that the last follower left and takes it for the author's. `max-height` then stays the same while `--available-height` moves.
- Shown with the bare functions only. In a component the likely case is a `Popover` with `transition` that opens again while it is leaving: `show()` reuses the element, and `hold()` stops the old follower. Prove it in the component first. If no component can reach it, write "Not reproduced" with the evidence and stop.
- An author's own `max-height` (inline before the first placement, or from a stylesheet) must still win after a reopen. While the popover leaves, its size should not jump, so taking the value off in `stop()` can be wrong.

## Acceptance

- [ ] A test with the component fails on the base and passes on the branch, and one shows that an author's `max-height` still wins after a reopen.
- [ ] The position tests, the tests of the parts that use `Popover`, and `pnpm e2e --only ui` in the current Chrome pass.
- [ ] A patch changeset for `@brumate/ui`.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
