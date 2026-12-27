---
id: ui-overlays-open-together
title: Two overlays that one click opens stack as two clicks do
status: done
spent: 353664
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
risk: medium
spike: false
hypothesis:
verify: pnpm --filter @brumate/ui test overlay
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/ui/src/overlay.ts
  - packages/ui/src/ModalOverlay.brm
  - packages/ui/src/Popover.brm
  - packages/ui/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: ui-offscreen-overlays
    kind: hard
    why: changes the same functions
---

# Two overlays that one click opens stack as two clicks do

## Goal

When one handler opens two overlays that are already in the page, the later one is on top with focus, and Escape closes it and then the other.

## Context

- Found by the review of `ui-offscreen-overlays` (2026-12-27), in happy-dom, on its base and its branch. Two closed overlays, then `first = true; second = true` in one handler. Both end `inert`. Escape closes the second only. The first stays open with focus on `<body>`, the page stays `inert`, and a second Escape does nothing. Seen with two modals, and with a modal and a popover.
- The cause is likely the one of `ui-offscreen-overlays`: both mount before either makes the page `inert`, and only an open on load or after an `#offscreen` show goes through `queueLoad`. Prove it first.
- Two overlays with `isOpen` in one `#if` work.
- A single overlay that a press opens must not open later than it does now.

## Acceptance

- [ ] Tests open two modals, and a modal with a popover, in one handler. The top one has focus, Escape closes it and then the other, and nothing stays `inert`. They fail before the fix.
- [ ] A test opens two in one handler and closes the first in the next one, before the second has opened.
- [ ] The same steps work in a real browser.
- [ ] A changeset (patch) for `@brumate/ui`.
