---
id: simplify-vite
title: Trim the Vite plugin and the CLI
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
verify: `pnpm build && pnpm --filter brumate test && pnpm --filter website build && pnpm e2e`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/vite.ts
  - packages/brumate/src/server-files.ts
  - packages/brumate/src/scan.ts
  - packages/brumate/src/cli.ts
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

# Trim the Vite plugin and the CLI

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code and repeated logic from `vite.ts` (3.8k lines, 230 lines never run by unit tests), `server-files.ts`, `scan.ts` and `cli.ts`. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `vite.ts` serves three outputs per file (`?brumate-server`, `?brumate-client`, `?brumate-render`), dev and build, and the feature flags: look for dev and build paths that repeat. Part of the uncovered code runs only in `pnpm e2e` and in the website build; do not call it dead before both pass. `cli.ts` is 99 lines, all run by e2e only. Unused: `MIDDLEWARE` (server-files.ts). Estimated removable: 200 to 500 lines.
- A hot file: this node is its only owner. Moving code into modules (dev server, build, virtual modules) is allowed as the first commit.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

L: one 3.8k-line hot file whose failures show only in builds and e2e.

## Notes for the worker

- Run the website build and `pnpm e2e` (full) before the PR leaves draft: the plugin is the glue of every example.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
