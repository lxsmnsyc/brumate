---
id: module-script-names
title: A helper can read a name that script module imports
status: done
spent: 461871
priority: should
type: fix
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
verify: pnpm --filter brumate test modules
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/modules.ts
  - packages/brumate/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# A helper can read a name that script module imports

## Goal

A component whose `<script module>` imports a name compiles when it calls a function of a `.brm.ts` module that reads the same name.

## Context

Found by `simplify-ui-color-date` (2026-12-27). `main` has the bug too.

- `App.brm` has `<script module> import type { Color } from './color.ts' </script>` and calls `useColor()` of `state.brm.ts`, whose body has `$signal<Color>(first)` with its own `import type { Color }`. The server output fails, in dev and in build: `Identifier Color has already been declared`.
- With a value import in `<script module>`, every output fails with BRM060, `"Color" is already declared`.
- With the import in the instance `<script>` it works, because the copy gets the alias `useColor_Color`.
- Cause: `expandModules` in `packages/brumate/src/modules.ts` collects the taken names from `file.instanceScript.program` only. It also writes `import { Color }` without `type`, because the kind of the import is dropped when the imports of the module are collected.

## Acceptance

- [ ] Tests for `import type`, `import { value, type Color }`, a value import, and a function, a const and a type that `<script module>` declares itself, each with a helper that reads the same name. The names come from the same file and from different files, and the helper still reads its own. They fail before the fix where the bug shows.
- [ ] The three outputs parse, and a page built with Vite renders the right value.
- [ ] No snapshot changes, or each change is explained.
- [ ] A changeset (patch).

## Sizing

S: one set of names and the kind of an import.
