---
id: in-order-catch
title: The in-order page shows the #catch of a #try inside a #loading body
status: done
spent: 70000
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
  - packages/brumate/src/runtime/server.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# The in-order page shows the #catch of a #try inside a #loading body

## Goal

The page that the server renders in order (for crawlers, `inOrder`) shows the same final markup as the streamed page when a `#try` inside an unguarded `#loading` body fails.

## Context

- Input: a `#loading` body 0 with no `#try` around it holds a `#try` body 1, and the memo of body 1 rejects.
- Streamed page: `<!--b0.0:1--><u>caught1</u><!--/b-->`. In-order page: `<!--b0.0:1--><!--l0.0.0--><i>wait1</i><!--/l--><!--/b-->`. A crawler indexes the loading fallback for good.
- Oracle: `docs/decisions.md` (about line 50): the server renders `#loading` and `#defer` bodies in place, in page order, with the same state as when they stream; an error goes to the nearest `#try`.
- Found by invariants-server-streaming (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The pinned `it.fails` test in `streaming.test.ts` is a passing `it`, and the DOM model there compares the in-order page with no exception for nested catches.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
