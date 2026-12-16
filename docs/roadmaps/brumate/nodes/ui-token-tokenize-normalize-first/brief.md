---
id: ui-token-tokenize-normalize-first
title: A token field finds tokens across adjacent text nodes
status: done
spent: 56621
priority: should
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
verify: pnpm --filter @brumate/ui test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/ui/src/token-field.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
