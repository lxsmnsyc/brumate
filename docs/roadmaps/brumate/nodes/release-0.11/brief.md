---
id: release-0.11
title: Release brumate 0.11.0
status: todo
priority: must
type: release
story:
early: false
outline: true
milestone: 0.11.0
target: main
ship: auto
land: auto
from: release/0.11
size: S
spike: false
hypothesis:
verify:
exclusive: []
fulfilled_by:
gate: true
added: 2026-12-06
spent:
owns: []
shared:
  - .changeset/*.md
  - packages/*/package.json
  - packages/*/CHANGELOG.md
reserves: []
provides: []
depends_on:
  - on: release-0.10.1
    kind: hard
    why: main is merged into release/0.11 after the patch
  - on: invariants
    kind: hard
    why: a must story of 0.11.0
  - on: simplify
    kind: hard
    why: a must story of 0.11.0
  - on: perf
    kind: hard
    why: a must story of 0.11.0
  - on: restart-before-core
    kind: hard
    why: a bug that the invariants story pinned
  - on: portal-moves-children
    kind: hard
    why: bugs that the tests of the invariants story found
  - on: nested-windowed-for
    kind: hard
    why: a compile failure that the review of the invariants story found
  - on: streamed-fallback-cleanup
    kind: hard
    why: a bug that the invariants story pinned
  - on: key-resume-equal
    kind: hard
    why: a bug that the invariants story pinned
  - on: ui-offscreen-overlays
    kind: hard
    why: a page with this bug has to be reloaded
  - on: ui-overlays-open-together
    kind: hard
    why: the same fault on another path
  - on: open-close-one-task
    kind: hard
    why: an overlay stays on the page after two quick presses
  - on: module-script-names
    kind: hard
    why: a build error in a supported page, found while the release was in work
  - on: children-end-block
    kind: hard
    why: children show old values on a common page, found while the release was in work
  - on: child-error-shown
    kind: hard
    why: a syntax error in a child hides behind an internal error
  - on: template-insert-flag
    kind: hard
    why: a template shows [object Object] in a production build
  - on: navigation-layout-context
    kind: hard
    why: a route loses the contexts of its layout after a navigation
  - on: route-slot-again
    kind: hard
    why: a route that a layout hides does not come back
  - on: portal-leftovers
    kind: hard
    why: content stays on the page after its owner has gone
  - on: streamed-load-trigger
    kind: hard
    why: client code in streamed content does not run
  - on: navigate-streamed-loading
    kind: hard
    why: streamed content never shows after a client navigation
  - on: browser-support
    kind: hard
    why: a must story of 0.11.0
---

# Release brumate 0.11.0

## Goal

Promote `release/0.11` to `main` and publish brumate 0.11.0, as release-0.10 did.

Outline: refine it when `plan.py refine` lists it.
