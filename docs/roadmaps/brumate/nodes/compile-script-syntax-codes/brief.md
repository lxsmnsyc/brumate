---
id: compile-script-syntax-codes
title: Script syntax errors carry a BRM code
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
verify: pnpm --filter brumate test property/compiler-stages/malformed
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
  - packages/brumate/test/property/compiler-stages/malformed.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-compiler-stages
    kind: hard
    why: its it.fails tests pin the bug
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
