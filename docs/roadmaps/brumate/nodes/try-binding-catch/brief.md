---
id: try-binding-catch
title: A #try catches a throw in a binding when its body has no other client code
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
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/block-machines/try
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/graph.ts
  - packages/brumate/test/property/block-machines/try.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-block-machines
    kind: hard
    why: its it.fails test pins the bug
---

# A #try catches a throw in a binding when its body has no other client code

## Goal

A `#try` whose body holds client code only as a binding, such as `{check(v)}`, ships its `#catch` body, so a throw in that binding during an update shows the `#catch` body, as `website/docs/effects.md` ("Errors in the browser") says.

## Context

- Today the body ships no `#catch` code, the throw goes to `brumate:error`, and the old content stays. With an `$effect` in the body the same page works.
- Cause guess: `tryCatchesClient` in `packages/brumate/src/graph.ts` does not count bindings that a write reaches as client code that can throw.
- Size: the fix may make more `#try` blocks ship their `#catch` body. List which fixtures change.
- Found by invariants-block-machines (2026-12-16); a fresh review reproduced it. Read that node's outcome for the input.
- Prove the bug first: the `it.fails` test fails as a plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.
- `client/**` and `boot.ts` are size-critical: report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) against a fresh base build. Budget 0.3 kB.

## Acceptance

- [ ] The `it.fails` test `try-binding-throw` in `test/property/block-machines/` is a passing `it`.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
