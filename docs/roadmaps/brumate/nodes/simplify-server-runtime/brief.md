---
id: simplify-server-runtime
title: Trim the server runtime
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
verify: `pnpm build && pnpm --filter brumate test && pnpm e2e --only browser-async,ui`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/runtime/html.ts
  - packages/brumate/src/runtime/shared.ts
  - packages/brumate/src/runtime/route-render.ts
  - packages/brumate/src/runtime/request.ts
  - packages/brumate/src/runtime/loader.ts
  - packages/brumate/src/runtime/static-loader.ts
  - packages/brumate/src/runtime/routes.ts
  - packages/brumate/src/runtime/router.ts
  - packages/brumate/src/runtime/stream.ts
  - packages/brumate/src/runtime/gather.ts
  - packages/brumate/src/runtime/stream-read.ts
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

# Trim the server runtime

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code and duplicated logic from `runtime/server.ts` (5.1k lines, the largest file) and its neighbours: rendering, memos, streaming, state records, request handling and routes. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `server.ts` has 116 uncovered lines and `isThenable` is written in four files. Rendering paths for `#loading`, `#defer` and lists that stream may repeat what the browser does in `runtime/client`; compare them, but keep both when the page format needs them.
- A hot file: this node is its only owner. If the worker finds a split pays (one module per feature, imports kept in `server.ts`), do it as the first commit of the PR, moving code only.
- Estimated removable: 400 to 800 lines, mostly by moving shared helpers and deleting repeated branches.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

L: highest risk of the story (every page renders through it), one 5k-line file, streaming states.

## Notes for the worker

- The `invariants` tests for server state against resume and for streaming guard this node; run them first and after each deletion. A snapshot diff in `test/render/*` is a bug until explained.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
