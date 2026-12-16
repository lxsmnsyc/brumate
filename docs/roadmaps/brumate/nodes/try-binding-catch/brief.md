---
id: try-binding-catch
title: A #try catches a throw in a binding when its body has no other client code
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
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/graph.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
