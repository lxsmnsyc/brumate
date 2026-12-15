---
id: offscreen-hidden-text
title: Top-level text of a hidden #offscreen body stays empty when a write reaches it
status: todo
priority: must
type: fix
story: invariants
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
verify: pnpm --filter brumate test property/block-machines/offscreen
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/branches.ts
  - packages/brumate/test/property/block-machines/offscreen.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-block-machines
    kind: hard
    why: its it.fails test pins the bug
---

# Top-level text of a hidden #offscreen body stays empty when a write reaches it

## Goal

In an `#offscreen` body that the browser rendered, the top-level text stays empty while the body is hidden, also when a write reaches it, and shows the current value when the body shows again. A server-rendered body already works.

## Context

- Contract: `website/docs/control-flow.md` ("Text at the top level is emptied") and `website/docs/reference-blocks.md` about line 45.
- Area: `offscreen` in `runtime/client/branches.ts`. Compare the browser-rendered path with the server-rendered one.
- Shares `branches.ts` with loading-reopen; they run one after the other.
- Found by invariants-block-machines (2026-12-16); a fresh review reproduced it. Read that node's outcome for the input.
- Prove the bug first: the `it.fails` test fails as a plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.
- `client/**` and `boot.ts` are size-critical: report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) against a fresh base build. Budget 0.3 kB.

## Acceptance

- [ ] The `it.fails` test `offscreen-hidden-text-update` is a passing `it`.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
