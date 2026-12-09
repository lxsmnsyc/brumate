---
id: simplify-codegen-markup
title: Trim codegen/markup.ts and the markup helpers
status: todo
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
verify: `pnpm --filter brumate test && pnpm --filter website check:samples`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/codegen/markup.ts
  - packages/brumate/src/codegen/starts.ts
  - packages/brumate/src/codegen/primitive.ts
  - packages/brumate/src/codegen/patch.ts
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

# Trim codegen/markup.ts and the markup helpers

## Goal

Remove dead branches and repeated logic from `codegen/markup.ts` (4.2k lines) and the helpers it calls, without changing any generated output. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `markup.ts` emits the markup of the server module, the render module and the client module, so branches repeat by target. Look for the same walk written for server, render and client, and for helpers that `codegen/client.ts` also defines (`callsTemplate`).
- After no-client-html, paths that built HTML strings for the browser may be unreachable: use the scan list and `pnpm test` to prove it. Estimated removable: 300 to 700 lines.
- A hot file: this node is its only owner. Moving code into per-target modules is allowed as the first commit if it makes the diff easier to review.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

L: 4.2k lines with three output targets; snapshot-bound, high blast radius.

## Notes for the worker

- The compiler-stage invariants and the snapshots of `test/fixtures/*.brm` and `test/render/*.brm` must not change at all. Any snapshot diff is a failure unless the brief of the node explains it.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
