---
id: simplify-runtime-rest
title: Trim stores, forms, navigation and other runtime modules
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
verify: `pnpm build && pnpm --filter brumate test`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/runtime/store.ts
  - packages/brumate/src/runtime/produce.ts
  - packages/brumate/src/runtime/produce-collections.ts
  - packages/brumate/src/runtime/rpc.ts
  - packages/brumate/src/runtime/serial.ts
  - packages/brumate/src/runtime/forms.ts
  - packages/brumate/src/runtime/navigate.ts
  - packages/brumate/src/runtime/rate-limit.ts
  - packages/brumate/src/runtime/trusted.ts
  - packages/brumate/src/runtime/cookies.ts
  - packages/brumate/src/runtime/cache.ts
  - packages/brumate/src/runtime/signals.ts
  - packages/brumate/src/runtime/batch.ts
  - packages/brumate/src/runtime/client-routes.ts
  - packages/brumate/src/runtime/calls.ts
  - packages/brumate/src/runtime/submission.ts
  - packages/brumate/src/runtime/events.ts
  - packages/brumate/src/runtime/context.ts
  - packages/brumate/src/runtime/idempotent.ts
  - packages/brumate/src/runtime/otel.ts
  - packages/brumate/src/runtime/env.ts
  - packages/brumate/src/runtime/secrets.ts
  - packages/brumate/src/runtime/search-params.ts
  - packages/brumate/src/runtime/skew.ts
  - packages/brumate/src/runtime/standard-schema.ts
  - packages/brumate/src/runtime/bundles.ts
  - packages/brumate/src/runtime/hot.ts
  - packages/brumate/src/runtime/nodes.ts
  - packages/brumate/src/runtime/defer.ts
  - packages/brumate/src/runtime/logo.ts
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
  - on: simplify-server-runtime
    kind: hard
    why: `isFile`, `isIndex`, `isBlob` and a `Content-Type` helper sit in both areas; the later node deletes the copy
---

# Trim stores, forms, navigation and other runtime modules

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code, unused exports and repeated helpers from the runtime modules that are neither the server core, the browser runtime nor devtools: `store.ts` (1.5k), `produce.ts`, `rpc.ts`, `serial.ts`, `forms.ts`, `navigate.ts`, `rate-limit.ts` and the small ones. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- Unused exports in knip: `produce.ts` (`isDraftable`, `prepare`, `getDraftState`, `createDraftOf`, `finalize`), `rpc.ts` (`submit`, `refreshMemos`), `rate-limit.ts` (`inRange`), `serial.ts` (`uploadPlugin`), `trusted.ts` (`POLICY`). Uncovered: `navigate.ts` 50 lines, `store.ts` 42, `sheets.ts` 49 (owned by simplify-devtools).
- Subpath exports named in `packages/brumate/package.json` are public API: keep their behavior. Estimated removable: 250 to 500 lines.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: about 30 files, no one file dominates; the order of work follows the scan list.

## Notes for the worker

- `navigate.ts` is also edited by the partial-* nodes (client apply, fallbacks, prefetch): start this node when none of them is open, or rebase on them.
- Public exports stay. An export that only tests import may go with its test.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
