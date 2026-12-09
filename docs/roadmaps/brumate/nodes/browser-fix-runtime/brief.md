---
id: browser-fix-runtime
title: Clear the runtime and compiled-code violations of the browser floor
status: todo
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
verify: pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/src/runtime/devtools-panel/**
  - packages/brumate/src/runtime/view-transitions.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-compat-check
    kind: hard
    why: works from the violation list in its outcome
---

# Clear the runtime and compiled-code violations of the browser floor

## Goal

Rewrite each use in the runtime, the devtools panel and the code the compiler writes that the check of [browser-compat-check](../browser-compat-check/brief.md) reports for the floor, so `pnpm check:browsers` reports none for these paths.

## Context

- Known at commit 55b519eb: `toSorted` and `toReversed` in `runtime/devtools-panel/{search,page,activity,graph,issues}.ts` (6 uses, Chrome 110, dev only). Use `[...list].sort(...)` and `[...list].reverse()`. Server-side `toSorted`, `toReversed` and `findLast` in `runtime/server.ts` and `codegen/*` run on Node 22 and stay.
- `requestIdleCallback` in `boot.ts` falls back to `setTimeout`. `startViewTransition` in `navigate.ts` and `events.ts` is behind a `typeof` check. These stay. `boot.ts` keeps its arrow functions and Array methods on purpose.
- The outcome of browser-compat-check is the list to work from. If it finds more in other files, such as `navigate.ts`, which other nodes edit, change only those lines and write the paths in `log.md`. Size is a requirement: report the gzip size of `todos` when `boot.ts` or `client/**` changes.

## Acceptance

- [ ] `pnpm check:browsers` reports no violation in the owned paths.
- [ ] A snapshot diff, if any, is reviewed and explained in `outcome.md`.
- [ ] `pnpm --filter brumate test` and `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] If `client/**` or `boot.ts` changed: gzip of `todos` within 0.3 kB of the baseline in [docs/performance.md](../../../../performance.md).

## Sizing

Few files, known rewrites. Context load low.

## Notes for the worker

- If the check finds nothing outside devtools-panel, this node is S and can finish in one commit.
- A user-visible change needs a `.changeset/` file. A dev-only rewrite with no behavior change needs none.
