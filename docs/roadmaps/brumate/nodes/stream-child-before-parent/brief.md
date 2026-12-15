---
id: stream-child-before-parent
title: A streamed body is sent after the body that holds its marker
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


# A streamed body is sent after the body that holds its marker

## Goal

A streamed `#loading` body always goes out after the template of the body that holds its marker, so its swap finds the marker and the body shows.

## Context

- Input: every gate open before the render. A `#try` body 0 holds a plain `#loading` body 1 and a `#try` body 3. Body 1 holds a `#try` body 2 that opens a block and then throws.
- Expected: body 1 shows, with the catch of body 2. Found: the template of body 1 is sent before the template of body 0, so its swap does nothing and body 1 keeps its fallback `wait1`. Without the throw the page sends no templates at all.
- Oracle: `docs/decisions.md` on `#loading` order and swaps; the DOM model `expectPage` in `streaming.test.ts`.
- Area: the order of streamed bodies in `runtime/server.ts` (`partsStream`). The seed and shrunk input are in the `it.fails` comment.
- Found by invariants-server-streaming (2026-12-16). Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The pinned `it.fails` test for this shape in `streaming.test.ts` is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
