---
id: open-close-one-task
title: A block that opens and closes in one task ends closed
status: done
spent: 291037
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
verify: pnpm --filter brumate test property/update-order
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/runtime/client/**
  - packages/brumate/src/codegen/client.ts
  - packages/brumate/test/**
  - packages/ui/src/ModalOverlay.brm
  - packages/ui/src/Popover.brm
  - packages/ui/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: ui-overlays-open-together
    kind: hard
    why: changes the same overlay components
  - on: portal-moves-children
    kind: hard
    why: changes the same client runtime files
  - on: key-resume-equal
    kind: hard
    why: changes the same client runtime files
---

# A block that opens and closes in one task ends closed

## Goal

An overlay whose toggle is pressed twice before the page reacts ends closed, and nothing of it stays in the page.

## Context

- Found by `ui-overlays-open-together` and confirmed by its review (2026-12-27), on `release/0.11` before that node.
- Smallest case: `<button onClick=(() => (open = !open))>` with `<ModalOverlay isOpen=$bind(open)>`, then two `click()` calls in one task. The overlay stays in the page and covers the toggle. Escape and a press outside do not close it. It also happens after a full open and close.
- A reader can reach it. In Chrome with the component chunks delayed by 2 s, two presses 200 ms apart left the overlay on the page, because the queued presses replay in one task.
- What is known: `change(true)` writes `mounted = true`. `change(false)` runs next and `hide` writes `mounted = false`. A later pass shows the overlay in the DOM while `mounted` reads false. So the `#if (mounted)` block seems to miss the second write. The cause is not proven.
- Prove the cause first, and find out whether it is in the runtime or in the component. If it is in the runtime, reproduce it with a small `.brm` page that uses no ui part: an `$effect` that writes a signal twice across two runs in one flush, with an `#if` on that signal. Fix it where the cause is.
- Check why the update order properties did not find it, and widen them if the cause is in the runtime.

## Acceptance

- [ ] `outcome.md` names the cause at file and line, with proof.
- [ ] A test of the smallest case, for ModalOverlay and Popover, fails before the fix and passes after it. If the cause is in the runtime, a test in `packages/brumate` does too.
- [ ] The case with delayed chunks works in a real browser.
- [ ] A changeset (patch), and the gzip size of `todos` in `outcome.md` if the runtime changes.
