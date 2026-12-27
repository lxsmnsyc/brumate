---
id: streamed-load-trigger
title: A load callback in a streamed body runs
status: done
spent: 505526
priority: must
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
verify: pnpm --filter brumate test streamed-load
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/runtime/boot.ts
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/runtime/client/**
  - packages/brumate/test/**
  - website/docs/page-format.md
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: restart-before-core
    kind: hard
    why: changes the same code of the loader
---

# A load callback in a streamed body runs

## Goal

`$client(…, 'load')` in a component of a streamed `#loading` or `#defer` body runs once, whenever the body arrives.

## Context

- Found by `streamed-fallback-cleanup`, and confirmed by its review in Chrome 159 with a production build streamed over `node:http` (2026-12-27), on `release/0.11` before that node, 3 of 3 runs.
- Smallest page: `const first = $memo(later(1500));` and `#loading (first) { <Leaf name=first.name /> } #else { <p>wait</p> }`, where `Leaf` has `$client(() => {…}, 'load')`. The console shows `TypeError: Cannot read properties of undefined (reading 'gone')`, and the callback never runs. With `later(0)` it runs.
- Cause: the script that swaps the body and the script with its state record are in one chunk, but the MutationObserver of the loader runs between them. It finds the trigger and calls `handle` before the scope exists. So it happens whenever the core has loaded before the body arrives.
- Existing tests do not see it, so look at why: happy-dom runs the scripts of a chunk in one task.
- Not tested yet: `#defer` bodies, the triggers `idle`, `visible` and `media`, an event on an element of the body before its record, and `brumate` 0.10.1 on `main`.
- `boot.ts` ships to every page. An order change on the server, with the record before the swap, may cost nothing on the client. Check what else depends on that order.

## Acceptance

- [ ] Tests with the real order of the stream cover `#loading` and `#defer`, each trigger, two bodies that settle in reverse order, and a nested `#loading`. They fail before the fix.
- [ ] The callback runs once, and its cleanup too.
- [ ] A real browser shows it with a production build.
- [ ] `outcome.md` says whether 0.10.1 has the bug, and gives the gzip size of `todos` on base and branch.
- [ ] A changeset (patch).
