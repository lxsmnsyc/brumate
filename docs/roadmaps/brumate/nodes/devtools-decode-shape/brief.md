---
id: devtools-decode-shape
title: decodeServerRecord returns a record or undefined for any header
status: done
spent: 60000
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
  - packages/brumate/src/runtime/devtools-calls.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
