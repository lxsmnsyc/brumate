---
id: invariants-ui
title: Property and model tests for the helpers of @brumate/ui
status: done
spent: 480000
priority: must
type: feature
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: low
spike: false
hypothesis:
verify: pnpm --filter @brumate/ui test property
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-14
owns:
  - packages/ui/test/property/**
shared:
  - packages/ui/package.json
  - pnpm-lock.yaml
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: follows its fast-check setup and seed rules
---

# Property and model tests for the helpers of @brumate/ui

## Goal

Test as properties the TypeScript helpers of `@brumate/ui` that the `simplify-ui-*` nodes will cut, so their deletions are guarded by more than example tests and e2e.

## Context

- Added on 2026-12-14 from a test-strategy audit. The `simplify` story estimates 850 to 2000 of its 3.1k to 7.1k removable lines in `packages/ui`, but no other child of `invariants` covers `packages/ui`. The `simplify-ui-*` nodes depend on the story `invariants`, so this node now gates them.
- Existing guards: example tests in `packages/ui/test/` (for example `color-*.test.ts`, `datefield.test.ts`) and `e2e/suites/ui/*`. None checks a statement over generated input.
- Properties to cover at least:
  - `color.ts`: `parseColor(formatColor(c, f))` equals `c` within channel rounding for every format; `parseColor` of any string returns a color or throws its documented error, never another exception; hue normalization lands in `[0, 360]` and keeps the same angle (360 stays 360, the slider max; a second pass may differ by one ulp).
  - `token-field.ts`: `normalize` is idempotent, keeps the text of its input, and leaves no two adjacent text segments; `tokenize` of any string never throws and its segments join back to the input text.
  - `segments.ts`: `parseDateParts` of any valid date string round-trips through its formatter; `null` gives empty parts; a malformed string throws, since `value` is `YYYY-MM-DD` or null (`website/ui/date-field.md`).
  - `toast.ts`: a model test of `ToastQueue` with generated sequences of add, close, pause, resume and timer ticks (fake timers): visible toasts never exceed the limit, a closed toast never returns, and order follows the model.
  - `style.ts` `mergeStyle`: the own value wins for each property it sets, and merging with `undefined` changes nothing.
  - `table.ts`: `nextSort` on a new column starts ascending and on the same column flips the direction; `clampWidth` always lands in `[min, max]` and is idempotent; `cssWidth` gives a valid CSS length for every `ColumnSize`.
- Add `fast-check` as a dev dependency of `packages/ui`, at the version `property-harness` added to `packages/brumate`. Copy the seed and `FC_RUNS` handling from `packages/brumate/test/property/support/run.ts` into `packages/ui/test/property/support/`; do not import across packages.

## Acceptance

- [ ] `packages/ui/test/property/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter @brumate/ui test property` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: six small modules, one of them a model test with timers. No DOM is needed except for `ToastQueue` if it touches one.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Do not change files under `packages/ui/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- The `packages/ui` suite is large and load-sensitive. Run only `test property` while working, and the full suite once before the outcome.
- Run the property suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake.
