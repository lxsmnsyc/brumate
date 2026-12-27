---
id: simplify-devtools
title: Trim devtools, the test helpers and the workbench
status: done
spent: 287211
priority: must
type: refactor
story: simplify
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
size: M
risk: low
spike: false
verify: `pnpm build && pnpm --filter brumate test`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/runtime/devtools.ts
  - packages/brumate/src/runtime/devtools-calls.ts
  - packages/brumate/src/runtime/devtools-flash.ts
  - packages/brumate/src/runtime/devtools-panel.ts
  - packages/brumate/src/runtime/devtools-panel/**
  - packages/brumate/src/runtime/testing.ts
  - packages/brumate/src/runtime/sheets.ts
  - packages/brumate/src/runtime/trace-browser.ts
  - packages/brumate/src/workbench.ts
  - packages/brumate/src/workbench-page.ts
  - packages/brumate/src/highlight.ts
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

# Trim devtools, the test helpers and the workbench

## Goal

Remove dead code and unused exports from the dev-only code: the devtools dock and panel (7.5k lines with the panel), `runtime/testing.ts`, the workbench and the highlighter. Dev tools stay as they work today. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- knip lists a dozen unused exports in `devtools-panel/*` (`drawGraphTab`, `drawPage`, `drawErrors`, `collectItems`, `ICONS`, `KINDS`) and `devtools-calls.ts`. `testing.ts` has 245 uncovered lines of 310, but a test helper that a user calls is public API: check `package.json` exports and `website/docs` before removal.
- Read the design rules in memory and the git history of a panel before changing it: the dock has no floating bar and shows the version when open. Estimated removable: 150 to 400 lines.
- The scan of 2026-12-27 replaces the estimates in this brief: about 125 lines. Work from its rows in `nodes/simplify-scan/candidates.md`. Do the `sure` and `likely` rows first. Do a `needs a test` row only when it clearly removes more lines than its helper and test logic add to the source, and leave the others with one line on why.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: many small files, low risk since dev only.

## Notes for the worker

- "Identical" in the candidate list is a claim to check. A review found copies that differ in one condition. Read all copies, condition by condition, before you merge them, and keep a copy that differs.
- `testing.ts` is also edited by partial-client-apply and partial-server-render: start this node when neither is open, or rebase on them.
- Open the dock in Chrome (`pnpm e2e --only devtools` if present, else a manual check) because happy-dom misses layout.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
