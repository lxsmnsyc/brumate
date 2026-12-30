---
id: simplify-codegen-markup
title: Trim the code generators
status: active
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
  - packages/brumate/test/**
  - packages/brumate/src/codegen/**
shared: []
reserves: []
provides: []
depends_on:
  - on: portal-leftovers
    kind: hard
    why: it changes the same generators, and a fix goes before a cleanup
  - on: simplify-scan
    kind: hard
    why: its candidate list names the lines to remove, with the evidence
  - on: invariants
    kind: hard
    why: its property tests guard the deletions in this area
---

# Trim the code generators

## Goal

Remove dead branches and repeated logic from `codegen/markup.ts` (4.2k lines) and the helpers it calls, without changing any generated output. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `markup.ts` emits the markup of the server module, the render module and the client module, so branches repeat by target. Look for the same walk written for server, render and client, and for helpers that `codegen/client.ts` also defines (`callsTemplate`).
- After no-client-html, paths that built HTML strings for the browser may be unreachable: use the scan list and `pnpm test` to prove it. Estimated removable: 300 to 700 lines.
- A hot file: this node is its only owner. Moving code into per-target modules is allowed as the first commit if it makes the diff easier to review.
- The scan of 2026-12-27 replaces the estimates in this brief: about 330 lines in `codegen/markup.ts`, `client.ts`, `template.ts`, `rewrite.ts` and `render.ts`. It found no walk that is written once for each target. This node also covers the files of the dropped `simplify-codegen-client`. Work from its rows in `nodes/simplify-scan/candidates.md`. Do the `sure` and `likely` rows first. Do a `needs a test` row only when it clearly removes more lines than its helper and test logic add to the source, and leave the others with one line on why.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

L: 4.2k lines with three output targets; snapshot-bound, high blast radius.

## Notes for the worker

- "Identical" in the candidate list is a claim to check. A review found copies that differ in one condition. Read all copies, condition by condition, before you merge them, and keep a copy that differs.
- The compiler-stage invariants and the snapshots of `test/fixtures/*.brm` and `test/render/*.brm` must not change at all. Any snapshot diff is a failure unless the brief of the node explains it.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
