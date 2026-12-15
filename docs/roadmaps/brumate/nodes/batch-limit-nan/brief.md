---
id: batch-limit-nan
title: batch refuses a limit that is not a positive integer
status: todo
priority: could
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
verify: pnpm --filter brumate test property/server-services/batch
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/batch.ts
  - packages/brumate/test/property/server-services/batch.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-server-services
    kind: hard
    why: its it.fails test pins the bug
---


# batch refuses a limit that is not a positive integer

## Goal

`batch` with `limit: NaN` (or another value that is not a positive integer) throws a clear error when it is created, instead of hanging every call.

## Context

- Found: `Math.max(1, NaN)` is `NaN`, so `flush` calls `readMany([])` once and every call hangs.
- The default identity is JSON and lossy (`{a: undefined}` equals `{}`); the docs promise nothing about it. Say so in the doc comment.
- Found by invariants-server-services (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] A test that `limit: NaN`, `0`, `-1` and `1.5` throw at creation.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
