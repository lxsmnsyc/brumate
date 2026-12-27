---
id: simplify-codegen-client
title: Trim the client, template and scope code generators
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
verify: `pnpm --filter brumate test && pnpm --filter website check:samples`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/codegen/client.ts
  - packages/brumate/src/codegen/template.ts
  - packages/brumate/src/codegen/scopes.ts
  - packages/brumate/src/codegen/rewrite.ts
  - packages/brumate/src/codegen/render.ts
  - packages/brumate/src/codegen/server.ts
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
  - on: simplify-codegen-markup
    kind: hard
    why: `callsTemplate` and the helpers of `patch.ts` and `template.ts` move between the two areas; run them in order to avoid conflicts
---

# Trim the client, template and scope code generators

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-codegen-markup](../simplify-codegen-markup/brief.md).

## Goal

Remove dead code and the logic that `codegen/client.ts`, `codegen/server.ts` and `codegen/render.ts` write twice, in 6.5k lines of codegen. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- Unused exports: `awaitsPromise` (render.ts), `loadingBody`, `isLoadingHeader` (scopes.ts), `serverFunctions` (server.ts). `client.ts` has 22 uncovered lines of 1176. The server and render generators are small (202 and 421 lines): look for what they repeat from `client.ts`. Estimated removable: 150 to 400 lines.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: six files, snapshot-bound.

## Notes for the worker

- Output of the generators does not change.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
