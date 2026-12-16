---
id: set-owner-on-throw
title: A component that throws before createScope does not leave its owner set
status: done
spent: 60000
priority: could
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
  - packages/brumate/src/runtime/client/components.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# A component that throws before createScope does not leave its owner set

## Goal

If a child component throws before `createScope`, the next component with a module still gets the right owner.

## Context

- Found by the review of invariants-scope-lifetimes-gaps (2026-12-16), by reading the code: `components.ts` ~60 and ~79 call `setOwner(parent)` then `Child(props)`. If `Child` throws before its `createScope`, the module-level `owner` stays set and the next component with a module gets the wrong owner. Rare, since `createScope` is the first call in compiled output.
- Prove it first with a test that throws before `createScope`; record it in `log.md`.
- Fix: clear `owner` in a `finally` in the callers. Keep SCP-15: for a module-less scope the owner waits for the next component.

## Acceptance

- [ ] A test throws in a child before `createScope` and checks the owner of the next component.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
