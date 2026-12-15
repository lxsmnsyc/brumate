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
  - on: browser-floor-vite
    kind: hard
    why: works from the violation list under the new floor
---

# Clear the runtime and compiled-code violations of the browser floor

## Goal

Rewrite each use in the runtime, the devtools panel and the code the compiler writes that the check of [browser-compat-check](../browser-compat-check/brief.md) reports for the floor, so `pnpm check:browsers` reports none for these paths.

## Context

- Floor since 2026-12-15: Vite's default `build.target` (Chrome 111, Edge 111, Firefox 114, Safari 16.4); see browser-floor-vite. `toSorted` and `toReversed` in the devtools panel (Chrome 110) are now inside it and stay.
- Left from the frozen list of browser-compat-check under that floor:
  - `runtime/client/updates.ts:1141` `Symbol.dispose` (Chrome 125). Read as a key, so a missing symbol gives `undefined`. Guard it so the check sees the guard, or mark it with the ignore that browser-floor-vite or this node adds to the script.
  - `runtime/view-transitions.ts:159-160` `document.startViewTransition` (Firefox 144, Safari 18). The callers test `typeof` first. Add a local guard the check understands.
  - `ClipboardItem` in `devtools-panel/copy.ts:387` (Firefox 127) is dev class and does not set the exit code; guard it if cheap.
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
