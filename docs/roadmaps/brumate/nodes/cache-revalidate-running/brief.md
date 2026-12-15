---
id: cache-revalidate-running
title: A cached call after revalidate never joins an older run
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
verify: pnpm --filter brumate test property/server-services/cache
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/cache.ts
  - packages/brumate/test/property/server-services/cache.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-server-services
    kind: hard
    why: its it.fails test pins the bug
---


# A cached call after revalidate never joins an older run

## Goal

A call of a `cached` function that starts after `revalidate(tag)` gets a value computed after the revalidation, never the result of a run that began before it.

## Context

- Input: a run of key k starts; `revalidate('t0')`; a second call of k starts while the first is still running. Found: the second call joins the old run and gets its value, from before the revalidation. Seed 20261209, shrunk `{"arg":0,"extraTags":[]}` in the `it.fails` comment.
- Cause: the shared `running` map is keyed by the call key only. Fix: include the tag versions in the key of `running`.
- Stale data only, no data of another caller.
- Found by invariants-server-services (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The `it.fails` test for a call after revalidate in `cache.test.ts` is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
