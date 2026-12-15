---
id: ui-token-tokenize-normalize-first
title: A token field finds tokens across adjacent text nodes
status: todo
priority: should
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
verify: pnpm --filter @brumate/ui test property/token-field
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/ui/src/token-field.ts
  - packages/ui/test/property/token-field.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-ui
    kind: hard
    why: its it.fails test pins the bug
---


# A token field finds tokens across adjacent text nodes

## Goal

`tokenize` finds the same tokens whether the text comes as one text segment or split over adjacent ones.

## Context

- Input: segments `[text "@", text " "]` with pattern `\S+` find no token; `[text "@ "]` finds one.
- Reachable: `TokenInput.brm` (~167) calls `tokenize(readSegments(element), pattern)`, and a contenteditable holds adjacent text nodes after a paste, an `insertText` command or IME input. The token shows only after another edit.
- Fix: call `normalize(segments)` at the start of `tokenize`.
- Found by invariants-ui (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.
- `@brumate/ui` is MIT: do not name or claim to port other component libraries.

## Acceptance

- [ ] The `it.fails` test for split segments in `token-field.test.ts` is a passing `it`.
- [ ] `pnpm --filter @brumate/ui test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `@brumate/ui`.
