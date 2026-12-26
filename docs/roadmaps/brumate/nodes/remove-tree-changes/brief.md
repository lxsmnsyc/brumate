---
id: remove-tree-changes
title: Remove the unread treeChanges counter
status: done
spent: 203044
priority: could
type: refactor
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
verify: pnpm --filter brumate test property/scope-lifetimes-gaps
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/scopes.ts
  - packages/brumate/src/runtime/client/resume.ts
  - packages/brumate/test/property/scope-lifetimes-gaps/ids.test.ts
  - docs/roadmaps/brumate/nodes/invariants-inventory/inventory.md
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes-gaps
    kind: hard
    why: its outcome found the counter has no reader
---

# Remove the unread treeChanges counter

## Goal

The client runtime no longer ships the `treeChanges` counter and `treeChanged`, which nothing reads.

## Context

- Found by the review of invariants-scope-lifetimes-gaps (2026-12-16): `treeChanges` and `treeChanged` (`scopes.ts` ~43, written at ~47, ~150, ~345) are called from `resume.ts` ~221 and bundled in the client, and only tests read them. Docs mention a descendants cache that does not exist.
- Remove the counter, `treeChanged` and its call; drop the SCP-09 tests and the SCP-09 row from the inventory (or mark it removed). Check no compiled output or docs page refers to it.

## Acceptance

- [ ] No reference to `treeChanges` or `treeChanged` remains in `packages/brumate/src`.
- [ ] The todos gzip size is in `outcome.md` and does not grow.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
