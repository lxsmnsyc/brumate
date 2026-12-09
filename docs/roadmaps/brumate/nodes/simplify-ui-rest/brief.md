---
id: simplify-ui-rest
title: Trim the remaining parts and helpers of @brumate/ui
status: todo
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
verify: `pnpm build && pnpm --filter @brumate/ui test && pnpm e2e --only ui`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/ui/src/overlay.ts
  - packages/ui/src/position.ts
  - packages/ui/src/layer.ts
  - packages/ui/src/contexts.ts
  - packages/ui/src/events.ts
  - packages/ui/src/interactions.ts
  - packages/ui/src/interact.brm.ts
  - packages/ui/src/press.brm.ts
  - packages/ui/src/hover.brm.ts
  - packages/ui/src/focus.brm.ts
  - packages/ui/src/drag.ts
  - packages/ui/src/drop.ts
  - packages/ui/src/fields.ts
  - packages/ui/src/token-field.ts
  - packages/ui/src/Popover*.brm
  - packages/ui/src/Modal*.brm
  - packages/ui/src/Dialog*.brm
  - packages/ui/src/Tooltip*.brm
  - packages/ui/src/Toast*.brm
  - packages/ui/src/toast.ts
  - packages/ui/src/tooltip.ts
  - packages/ui/src/transition.ts
  - packages/ui/src/Transition*.brm
  - packages/ui/src/Form.brm
  - packages/ui/src/TextField.brm
  - packages/ui/src/Checkbox*.brm
  - packages/ui/src/Radio*.brm
  - packages/ui/src/Switch.brm
  - packages/ui/src/Token*.brm
  - packages/ui/src/Sheet.brm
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

# Trim the remaining parts and helpers of @brumate/ui

## Goal

Remove dead code and repeated helpers from the overlay, interaction, form and feedback parts of `@brumate/ui` and its helper modules. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `overlay.ts` 622 lines, `contexts.ts` 413, `Popover.brm` 396, `position.ts` 312. Unused exports of `ui/src` are not scanned yet: the scan node lists them. Estimated removable: 150 to 400 lines.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: about 40 files, low risk.

## Notes for the worker

- Rendered markup and part props stay as they are.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
