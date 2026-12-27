---
id: simplify-ui-color-date
title: Trim the color, date, time and number parts of @brumate/ui
status: done
spent: 326591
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
verify: `pnpm build && pnpm --filter @brumate/ui test && pnpm e2e --only ui`
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/ui/src/internal/**
  - packages/ui/src/Color*.brm
  - packages/ui/src/color*.ts
  - packages/ui/src/Calendar*.brm
  - packages/ui/src/RangeCalendar.brm
  - packages/ui/src/Date*.brm
  - packages/ui/src/date-*.ts
  - packages/ui/src/calendar.ts
  - packages/ui/src/TimeField.brm
  - packages/ui/src/NumberField.brm
  - packages/ui/src/numbers.ts
  - packages/ui/src/segments.ts
  - packages/ui/src/Slider*.brm
  - packages/ui/src/slider.ts
  - packages/ui/src/locale.ts
  - packages/ui/src/I18nProvider.brm
shared:
  - packages/ui/package.json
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

# Trim the color, date, time and number parts of @brumate/ui

## Goal

Remove repeated code across the color, calendar, date, time, number and slider parts of `@brumate/ui`. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `color.ts` 694 lines, `ColorField.brm` 592, `ColorArea.brm` 550, `Calendar.brm` 538, `NumberField.brm` 517, `segments.ts` 586 and `calendar.ts` 453. Pointer and keyboard code in the color area, slider, wheel and thumb likely repeats. Estimated removable: 300 to 700 lines.
- The scan of 2026-12-27 replaces the estimates in this brief: about 195 lines. Work from its rows in `nodes/simplify-scan/candidates.md`. Do the `sure` and `likely` rows first. Do a `needs a test` row only when it clearly removes more lines than its helper and test logic add to the source, and leave the others with one line on why.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: about 45 files, one theme.

## Notes for the worker

- `packages/ui/package.json` exports every `./*.ts`, `./*.brm.ts` and `./*.brm` of `src`, so a new helper file there is new public API. Put each new shared helper in `packages/ui/src/internal/` and add `"./internal/*": null` as the first entry of `exports` (the ui area nodes add the same line). Check that an import of `@brumate/ui/internal/<file>` fails and that `pnpm e2e --only ui` still builds. Do not add an export to an existing public `.ts` file.
- "Identical" in the candidate list is a claim to check. A review found copies that differ in one condition. Read all copies, condition by condition, before you merge them, and keep a copy that differs.
- Rendered markup and part props stay as they are.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
