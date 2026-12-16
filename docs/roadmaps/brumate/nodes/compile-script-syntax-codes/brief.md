---
id: compile-script-syntax-codes
title: Script syntax errors carry a BRM code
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
  - packages/brumate/src/oxc.ts
  - packages/brumate/src/parser.ts
  - packages/brumate/src/error-catalog.ts
  - packages/brumate/test/error-codes.json
  - packages/brumate/skills/brumate/references/errors.md
  - website/docs/errors.md
shared: []
reserves: []
provides: []
depends_on: []
---

# Script syntax errors carry a BRM code

## Goal

A syntax error that oxc reports in a script of a `.brm` file (instance script, `<script module>`, a `.brm.ts` module, an expression in markup) reaches the user as a `BrumateError` with a `BRMnnn` code, as `website/docs/errors.md` line 7 says: "Each compile error of brumate has a code."

## Context

- Found by invariants-compiler-stages (2026-12-16), confirmed by a fresh review. `<script>let a = </script>` throws `BrumateError: Unexpected token (Generated.brm:1:17)` with no code. Other oxc messages pass through the same way: "Invalid Unicode escape sequence", "Missing initializer in const declaration", "Cannot assign to this expression".
- Cause: `oxc.ts` (about line 53) passes `result.errors[0]` as raw text, and `withCode` in `error.ts` adds a code only for catalog messages.
- One new code for "syntax error in a script", keeping oxc's message and location as the detail, is likely enough. Adding a code follows `docs/architecture/where-to-start.md` (new compile error): `src/error-catalog.ts`, `test/error-codes.json` and the skill's `references/errors.md` through an `UPDATE_SKILL=1` run, and `website/docs/errors.md`. Never change or reuse a code.
- Prove the bug first: the two `it.fails` tests in `test/property/compiler-stages/malformed.test.ts` fail as plain `it` on `feat/invariants`. Record the command, commit and result in `log.md`.

## Acceptance

- [ ] Both `it.fails` tests in `malformed.test.ts` are passing `it` tests, and the plain test that pins the uncoded message class is removed or changed to expect none.
- [ ] The new code is in the catalog, `error-codes.json`, the skill's `errors.md` and `website/docs/errors.md`.
- [ ] `pnpm --filter brumate test`, `pnpm --filter website check:samples`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
