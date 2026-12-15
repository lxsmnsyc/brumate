---
id: in-order-catch
title: The in-order page shows the #catch of a #try inside a #loading body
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
verify: pnpm --filter brumate test property/server-streaming
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/test/property/server-streaming/streaming.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-server-streaming
    kind: hard
    why: its it.fails test pins the bug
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
