---
id: restart-before-core
title: A page that stops and starts before the core loads keeps its stream
status: done
spent: 291367
priority: should
type: fix
story:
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
verify: pnpm --filter brumate test property boot
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/src/runtime/boot.ts
  - packages/brumate/src/runtime/client/resume.ts
  - packages/brumate/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: its it.fails test pins the bug
---

# A page that stops and starts before the core loads keeps its stream

## Goal

`start(); stop(); start()` before the core has loaded gives the same page as one `start()`.

## Context

- Found by the review of property-core-waits (2026-12-26), on the base, with one copy of the runtime. On a page with a promise prop and a late chunk, the promise never settles and 1 record stays in `$brm`. Clicks still work.
- Cause: `stop()` at the end of `src/runtime/boot.ts` runs `core?.then((client) => client.dispose())`. The `init` of the new loader runs before that `dispose`, and `pause()` in `runtime/client/resume.ts` then removes the `queue.push` of the new core, stops its marker observation and ends its loads.
- The comment of `dispose` says that no caller stops and restarts on the same DOM. Check that first: tests, HMR, the live samples of the website, embedders. If nothing real can reach it, say so in `outcome.md`, state the limit where `stop` is documented, and turn the pin into a test of that limit.
- `boot.ts` ships to every page and keeps its style on purpose. Report the gzip size of `todos` on base and branch.

## Acceptance

- [ ] The `it.fails` pin becomes a passing test, or the limit is documented and tested.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass, and a patch changeset is there if users can see the change.
