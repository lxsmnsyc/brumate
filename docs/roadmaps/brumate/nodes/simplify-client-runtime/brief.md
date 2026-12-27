---
id: simplify-client-runtime
title: Trim the browser runtime
status: dropped
priority: must
type: refactor
story: simplify
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
size: M
risk: medium
spike: false
verify: `pnpm build && pnpm --filter brumate test && pnpm bench --only brumate --scenario todos`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/runtime/client/**
  - packages/brumate/src/runtime/client.ts
  - packages/brumate/src/runtime/boot.ts
  - packages/brumate/src/runtime/features.ts
  - packages/brumate/src/features.ts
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

# Trim the browser runtime

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code, unused exports and duplicated helpers from the browser runtime: `runtime/client/*` (8.6k lines), `client.ts`, `boot.ts` and the feature flags. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- About 9.5k lines. Unused exports in knip: `waits.ts` (`join`, `until`, `leave`, `fault`, `fillRange`), `guesses.ts`, `handlers.ts`, `scopes.ts`, `updates.ts` (`flush`), `code.ts`, `boot.ts`. 202 lines of `runtime/client` and 61 of `boot.ts` are not covered.
- Size is a requirement: each helper stays its own export. `boot.ts` keeps arrow functions and Array methods on purpose; do not restyle it. Estimated removable: 300 to 500 lines.
- The 24 feature flags in `runtime/features.ts` are a size tool, not dead code. Remove a flag only when no build turns it off any more (grep the Vite plugin and `features.ts`) and its off path is unreachable.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: many small edits across 40 files; the gzip size needs a check.

## Notes for the worker

- Do not change the page format. `todos` gzip JS before `load` must not grow by more than the 0.3 kB budget; record it.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
