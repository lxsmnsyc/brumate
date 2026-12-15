---
id: invariants-resume-roundtrip
title: Property tests that the browser resumes what the server rendered
status: done
spent: 805000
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
verify: pnpm --filter brumate test property/resume-roundtrip
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/resume-roundtrip/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers and the source generator
---

# Property tests that the browser resumes what the server rendered

## Goal

Test as properties that the page state the server writes and the browser reads agree: for generated pages and generated state values, resuming the HTML gives the same slots, scopes and DOM as rendering in the browser from the same props, and any sequence of events then gives the same DOM from both starting points.

## Context

- Source: `packages/brumate/src/runtime/server.ts` (state records through seroval), `runtime/client/resume.ts`, `state.ts`, `guesses.ts`; `website/docs/page-format.md`; `docs/decisions.md` on state records and dedupe.
- Existing guards: `test/differential/` (a table of pages, props and known divergences), `test/resume.test.ts`, `test/state-dedupe.test.ts`, `test/same-data.test.ts`, `test/serial-entry.test.ts`, `test/seroval-validate.test.ts`. This node adds generated values and event sequences, not more table rows.
- Method: generate values of every type the page format supports (numbers incl. `-0` and `NaN`, bigint, strings with `<`, `</script>`, `]]>` and lone surrogates, `Date`, `Map`, `Set`, `URL`, nested and shared references, cycles, `undefined` in arrays, sparse arrays). Check the round trip server state to browser state equals the input under structural equality, and shared references stay shared (the dedupe invariant).
- Dev tools records (added 2026-12-14 from a test-strategy audit): `runtime/devtools-calls.ts` `decodeServerRecord(encodeServerRecord(r))` equals `r` for generated records, and `decodeServerRecord` of any header string returns a record or `undefined`, never throws. `simplify-devtools` cuts in this file.
- Known divergences in `test/differential/data.ts` are not counterexamples; keep that table as the list of accepted ones and cite it.

## Acceptance

- [ ] `packages/brumate/test/property/resume-roundtrip/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/resume-roundtrip` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: value generators for the page format and a differential driver; happy-dom runs are slow, so keep the run counts bounded.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
