---
id: invariants-inventory
title: List the implicit invariants with their source locations
status: active
priority: must
type: chore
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
verify: 
exclusive: []
fulfilled_by:
gate: false
owns:
  - docs/roadmaps/brumate/nodes/invariants-inventory/**
shared: []
reserves: []
provides: []
depends_on: []
---

# List the implicit invariants with their source locations

## Goal

Write the list of invariants the code relies on without stating them, one row each, with the source location, the area, how to check it (property test, model check, proof, or example test) and the child node that covers it. The list scopes "all" for the story.

## Context

- Source: the story brief `docs/roadmaps/brumate/nodes/invariants/brief.md` and the survey in its Context section.
- The area children start without waiting for this list, from the areas named in the story. They read `inventory.md` when it lands and add missing rows to their own outcome. This node assigns each row to a child, or to a new child when no area fits.
- Read `docs/decisions.md`, `docs/architecture.md`, and the comments of `packages/brumate/src/runtime/client/*.ts` (the header of `updates.ts`, `blocks.ts`, `scopes.ts`, `resume.ts`) and `packages/brumate/src/runtime/server.ts`, `graph.ts`, `plan.ts`, `codegen/*`. Existing guards: `test/order.test.ts`, `test/client-order.test.ts`, `test/scope-ids.test.ts`, `test/state-dedupe.test.ts`, `test/differential*.test.ts`, `test/resume.test.ts`, `test/clone-bodies.test.ts`, `test/fixtures.test.ts`. A row that one of them already guards cites it.

## Acceptance

- [ ] `docs/roadmaps/brumate/nodes/invariants-inventory/inventory.md` has a table with the columns id, statement, source (file:line), area, check, covered by, existing guard.
- [ ] Every runtime module under `packages/brumate/src/runtime/client/` and the compiler stages `analyze.ts`, `graph.ts`, `plan.ts`, `codegen/*` and `runtime/server.ts` appear in at least one row or in a short "no invariant found" list.
- [ ] Every row names a covering child of the story. Rows that no child covers are listed with a proposed new child.
- [ ] `outcome.md` states the row count per area.

## Sizing

One document from reading code; no source changes.

## Notes for the worker

- Prefer statements a test can falsify ("a memo read in an update sees every write of the same pass") over descriptions.
- Do not edit other briefs. Report a gap in `outcome.md`; the orchestrator adds the child.
