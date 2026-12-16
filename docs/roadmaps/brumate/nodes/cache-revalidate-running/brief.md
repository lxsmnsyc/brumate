---
id: cache-revalidate-running
title: A cached call after revalidate never joins an older run
status: done
spent: 79682
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: auto
land: direct
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/cache.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
