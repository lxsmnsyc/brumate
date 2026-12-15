---
id: devtools-decode-shape
title: decodeServerRecord returns a record or undefined for any header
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
verify: pnpm --filter brumate test property/resume-roundtrip/devtools-record
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/devtools-calls.ts
  - packages/brumate/test/property/resume-roundtrip/devtools-record.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-resume-roundtrip
    kind: hard
    why: its it.fails tests pin the bug
---

# decodeServerRecord returns a record or undefined for any header

## Goal

`decodeServerRecord` in `runtime/devtools-calls.ts` returns a record or `undefined` for any header string, as its doc comment says.

## Context

- Input: the headers `0`, `null`, `[]` and `%22x%22` return the raw `JSON.parse` result. The only caller, `readCall` (about line 282), does `?? {}` and destructures, so fields go missing; no crash. Only the dev server sets the header.
- Fix: accept the parse result only when it is a non-array object.
- Found by invariants-resume-roundtrip (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` tests fail as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The DEV-04 `it.fails` test in `devtools-record.test.ts` is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
