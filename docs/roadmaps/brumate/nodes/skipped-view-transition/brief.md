---
id: skipped-view-transition
title: A skipped view transition logs no error
status: done
spent: 76985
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
verify: pnpm --filter brumate test view-transitions
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/runtime/view-transitions.ts
  - packages/brumate/test/view-transitions/**
  - website/src/theme-switch.ts
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# A skipped view transition logs no error

## Goal

A navigation or a `transition()` that starts while another view transition runs logs no unhandled `AbortError`.

## Context

The website suite of `pnpm e2e` failed once with an empty page error at "/docs: a navigation with no click returns to /". The review of `navigation-layout-context` found the cause (2026-12-27): the browser skips the running transition, its `ready` promise rejects with `AbortError: Transition was skipped`, and nobody catches it. Without the fix, 9 of 20 runs of that path failed. With a catch, 0 of 20.

`ready` also rejects when the update throws. The callers wait for `updateCallbackDone`, which rejects with the same error, so a catch on `ready` hides nothing.

## Acceptance

- [ ] A test that fails before the fix, for a transition that is skipped. An error of the update still reaches the caller.
- [ ] The catch is there with and without the `viewTransitions` build flag.
- [ ] The theme switch of the website has the same catch.
- [ ] 20 runs of the path in Chrome with no page error.
- [ ] A changeset (patch).
