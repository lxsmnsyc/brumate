---
id: simplify-editor-tooling
title: Trim the checker, the printers and the editor chain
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
risk: low
spike: false
verify: `pnpm build && pnpm test && pnpm typecheck`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/check.ts
  - packages/brumate/src/check-command.ts
  - packages/brumate/src/print.ts
  - packages/brumate/src/inspect.ts
  - packages/brumate/src/a11y.ts
  - packages/language-core/src/**
  - packages/typescript-plugin/src/**
  - packages/language-server/src/**
  - packages/tsc/src/**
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

# Trim the checker, the printers and the editor chain

Dropped on 2026-12-27: the scan found too little here for a node of its own. Its rows of the candidate list go to [simplify-sweep](../simplify-sweep/brief.md).

## Goal

Remove dead code and repeated helpers from `check.ts` (`toTypeScript`, 1.3k lines), the command that runs it, the printers and the editor packages. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `check.ts` has 108 uncovered lines, `print.ts` 34. `hasEvent` and `nodeLabel` exist in two files. The editor packages import `brumate/dist`: run `pnpm build` first. Estimated removable: 100 to 300 lines.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: several packages, low risk.

## Notes for the worker

- Mapped TypeScript output must not change: the language-core tests and `brumate-tsc` runs on the examples guard it.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
