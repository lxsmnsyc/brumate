---
id: browser-support
title: Brumate runs in 95% of browsers
status: todo
priority: must
type: story
outline: true
milestone: 0.11.0
target:
from:
size: L
spike: false
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-06
owns: []
shared: []
reserves: []
provides: []
depends_on: []
---

# Brumate runs in 95% of browsers

## Goal

Brumate and @brumate/ui work in the browsers of the browserslist query `cover 95%, not ie 11` (the maintainer, 2026-12-06). IE 11 is left out: it has no ES modules or Proxy.

## Context

- On 2026-12-06 the oldest browsers of that query were Chrome 103, Firefox 115, Safari and iOS 15.6, Samsung 29, UC 15.5 and QQ 14.9.
- APIs in the runtime and ui newer than that floor: `popover` (Chrome 114, Firefox 125, Safari 17; 39 uses in ui), `toSorted`/`toReversed` (Chrome 110), `Set.prototype.union` (Chrome 122), `checkVisibility` (Safari 17.4), `requestIdleCallback` (no Safari), `moveBefore` and `startViewTransition` (check they are guarded). CSS and the build target need the same check.
- Needs a check that keeps it true: a compat lint of the shipped code against the query, and the build target set from it. Playwright ships only current engines, so older engines need another way to test.

Outline: not broken into a brief yet. Refine it when `plan.py refine` lists it.
