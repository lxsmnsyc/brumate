---
id: held-error-reset-resume
title: Reset after an error the server held shows the #catch again in the resumed page
status: done
spent: 190000
priority: should
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: commit
land: direct
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/**
  - packages/brumate/src/runtime/server.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Reset after an error the server held shows the #catch again in the resumed page

## Goal

In a resumed page, `reset` of a `#catch` whose error came from a memo the server held computes the memo again and shows the `#catch` body when it still fails.

## Context

- Input: `#try { <p>{m0}</p> } #catch (error, reset) {...}`, `m0 = $memo(fail(a > 0))`, the server caught the error (start `a = 1`), click reset. Expected the `#catch` body again; found an empty `<p class="r0"></p>`. Docs: `docs/decisions.md` ~133 (a memo that computes again holds a value again), `website/docs/effects.md` ~410 (`reset`).
- Cause not found: `stateValue` and `heldError` (`server.ts` ~1877-1907) send a `MemoError`. Start with a root-cause step (root-cause skill): is the slot sent or kept for a memo that only the `#try` body reads, and does reset recompute it? Record the diagnosis in `log.md` before changing code.
- Not the same cause as `try-binding-catch` or `loading-reopen` (checked in review).
- Found by compiler-runtime-oracle (2026-12-16), confirmed by a fresh review that read the compiled output. Prove the bug first: the `it.fails` test in `property/compiler-runtime/held-errors.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`. Snapshot diffs in `test/fixtures` and `test/render` must be explained in `outcome.md`.

## Acceptance

- [ ] The `it.fails` pin in `held-errors.test.ts` is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm --filter website check:samples` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
