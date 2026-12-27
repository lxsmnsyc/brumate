---
id: simplify-analyze
title: Trim the analyzer and the graph
status: dropped
priority: must
type: refactor
story: simplify
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
size: L
risk: high
spike: false
verify: `pnpm --filter brumate test`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/analyze.ts
  - packages/brumate/src/graph.ts
  - packages/brumate/src/model.ts
  - packages/brumate/src/macros.ts
  - packages/brumate/src/nesting.ts
  - packages/brumate/src/pending-reads.ts
  - packages/brumate/src/oxc.ts
  - packages/brumate/src/ast.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: simplify-scan
    kind: hard
    why: its candidate list names the lines to remove, with the evidence
  - on: invariants
    kind: hard
    why: its property tests guard the deletions in this area
---

# Trim the analyzer and the graph

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code and repeated walks from `analyze.ts` (3.5k lines) and the stages around it: graph, model, macros, nesting and pending reads. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- 116 uncovered lines in `analyze.ts`, 29 in `graph.ts`. Unused exports: `RENAMED_MACROS`, `isSignalsImport`, `nestingProblem`, `nestingMessage`, `pendingReadMessage`. `calleeName`, `hasUseServer`, `isFunction` and `isWithinAny` exist in several files; this node keeps one copy of each in its files, and `simplify-sweep` fixes the copies that other nodes own. Estimated removable: 250 to 600 lines.
- A hot file: this node is its only owner. Error codes in `error-catalog.ts` never change or get reused, even when the check that raised one is deleted as unreachable; a code whose check goes stays in the catalog.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

L: 3.5k-line hot file read by every later stage; wrong deletion shows only in rare programs.

## Notes for the worker

- The scope and cleanup invariants and the compiler-stage invariants guard this node. No `BRMnnn` message changes.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
