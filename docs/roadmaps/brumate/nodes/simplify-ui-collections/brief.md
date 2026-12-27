---
id: simplify-ui-collections
title: Trim the collection parts of @brumate/ui
status: done
spent: 408019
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
  - packages/ui/src/GridList*.brm
  - packages/ui/src/Table*.brm
  - packages/ui/src/Tree*.brm
  - packages/ui/src/ListBox*.brm
  - packages/ui/src/ComboBox.brm
  - packages/ui/src/Select*.brm
  - packages/ui/src/Menu*.brm
  - packages/ui/src/Autocomplete.brm
  - packages/ui/src/Tag*.brm
  - packages/ui/src/Column*.brm
  - packages/ui/src/Row.brm
  - packages/ui/src/Cell.brm
  - packages/ui/src/collection.ts
  - packages/ui/src/table.ts
  - packages/ui/src/tree.ts
  - packages/ui/src/menu.ts
  - packages/ui/src/tags.ts
  - packages/ui/src/virtualizer.ts
  - packages/ui/src/windowed.ts
  - packages/ui/src/data.brm.ts
  - packages/ui/src/data.ts
  - packages/ui/src/navigation-tree.ts
  - packages/ui/src/NavigationTree*.brm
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

# Trim the collection parts of @brumate/ui

## Goal

Remove repeated code across the list, table, tree, menu and select parts of `@brumate/ui` by moving it into the shared modules (`collection.ts`, `table.ts`, `tree.ts`) or deleting what no part uses. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- `GridList.brm` 758 lines, `Table.brm` 698, `ComboBox.brm` 533, `Tree.brm` 532, `ListBox.brm` 418 and `Select.brm` 347 share keyboard, selection and focus code. The `packages/ui` suite is large and load-sensitive: do not loop it to chase a flake. Estimated removable: 400 to 900 lines.
- `@brumate/ui` is MIT: do not name or claim to port other component libraries in code or docs.
- The scan of 2026-12-27 replaces the estimates in this brief: about 330 lines. Work from its rows in `nodes/simplify-scan/candidates.md`. Do the `sure` and `likely` rows first. Do a `needs a test` row only when it clearly removes more lines than its helper and test logic add to the source, and leave the others with one line on why.

## Acceptance

- [ ] Lines removed are recorded in `outcome.md`: per file, before and after (`git diff --stat`), and the total for this area.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit, or `pnpm e2e --only <area>` when the area is narrow.
- [ ] Every snapshot diff is explained in `outcome.md`; an unexplained diff is a bug.
- [ ] `pnpm bench --only brumate --scenario todos` run alone; gzip JS before `load` recorded (not gated).
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: about 40 files, one theme.

## Notes for the worker

- `packages/ui/package.json` exports every `./*.ts`, `./*.brm.ts` and `./*.brm` of `src`, so a new helper file there is new public API. Put each new shared helper in `packages/ui/src/internal/` and add `"./internal/*": null` as the first entry of `exports` (the ui area nodes add the same line). Check that an import of `@brumate/ui/internal/<file>` fails and that `pnpm e2e --only ui` still builds. Do not add an export to an existing public `.ts` file.
- "Identical" in the candidate list is a claim to check. A review found copies that differ in one condition. Read all copies, condition by condition, before you merge them, and keep a copy that differs.
- Part props, slots and rendered markup stay as they are; `pnpm e2e --only ui` and the website /ui pages check them in a real browser.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
