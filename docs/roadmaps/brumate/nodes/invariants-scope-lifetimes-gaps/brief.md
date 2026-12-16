---
id: invariants-scope-lifetimes-gaps
title: Property tests for the scope lifetime rows left uncovered
status: done
spent: 610000
priority: must
type: feature
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes-gaps
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/test/property/scope-lifetimes-gaps/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes-await
    kind: hard
    why: its outcome lists the rows left uncovered
---


# Property tests for the scope lifetime rows left uncovered

## Goal

Tests for the scope lifetime rows of `inventory.md` that no test names: SCP-07, 08, 09, 10, 11, 13, 14, 15, 17, 18, 19 (as marked "uncovered" there).

## Context

- The review of invariants-scope-lifetimes-await (2026-12-16) found these rows name a cover that does not exist. SCP-07, 08, 09 and 19 are cheap model tests on the runtime without a page; SCP-17 and 18 touch page leave and route trees (`leavePage`, `leaveRoutes`, `treeChanges`).
- Reuse the harnesses of `property/scope-lifetimes`, `property/block-machines` and `property/signal-model` by import. Oracles from `docs/decisions.md` and the docs, not the code.
- Pin each counterexample with `it.fails` and list it in `outcome.md` as a proposed fix node; a security weakness goes only in the final reply. Prove each property catches a runtime mutation, then restore it.

## Acceptance

- [ ] Each listed row has a test, or a reason in `outcome.md`; `covered by` updated in `inventory.md`.
- [ ] The folder passes at the default run count in under 60 s.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
