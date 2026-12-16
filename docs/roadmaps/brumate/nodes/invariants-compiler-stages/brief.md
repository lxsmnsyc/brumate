---
id: invariants-compiler-stages
title: Property tests for compiler stage invariants
status: done
spent: 590000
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
verify: pnpm --filter brumate test property/compiler-stages
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/compiler-stages/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers and the source generator
---

# Property tests for compiler stage invariants

## Goal

Test as properties the invariants between the compiler stages, so later deletions in `analyze.ts`, `graph.ts`, `plan.ts` and `codegen/*` cannot change them unseen: compile is deterministic, the graph is acyclic and its client roots cover every live node, the plan assigns each scope one ID and each anchor one slot, and the server, client and render modules of one file agree on the plan (same scope IDs, same part split, same names).

## Context

- Source: `packages/brumate/src/compile.ts` (the stage order), `analyze.ts` (scopes, reads and writes), `graph.ts`, `project.ts`, `plan.ts`, `codegen/server.ts`, `codegen/client.ts`, `codegen/render.ts`; `docs/ir.md` for the data between stages.
- Existing guards: `test/fixtures/*.brm` snapshots of each stage, `test/scope-ids.test.ts`, `test/codegen.test.ts`, `test/differential*.test.ts`. Snapshots pin examples; none checks a statement over generated sources.
- Properties to cover at least: compile twice gives byte-equal output; the output does not depend on the order of declarations that do not depend on each other; every name a client part imports from `$$b` exists in the runtime exports (so tree-shaking cannot drop a used helper); every `?brumate-client&part=` import resolves; every read of a signal in markup is in the graph; a write marks every reader reachable; `compile` never throws on a generated valid source and always reports a `BRMnnn` code for an invalid one (mutate a valid source).
- Malformed input (added 2026-12-14 from a test-strategy audit): `parser.ts`, `oxc.ts`, `modules.ts` (`parseModule`) and the private `decodeReferences` of `codegen/markup.ts` read source that the user writes, and `simplify-compiler-modules` and `simplify-codegen-markup` cut in them. Beyond mutated valid sources, feed `compile` arbitrary strings, truncated sources and sources with unbalanced tags, braces and entity references (`&#`, `&#x110000;`, `&amp` without `;`). The property: it returns output or reports diagnostics with a `BRMnnn` code; it never throws another exception and never hangs (a time limit per run).
- Do not cover the signal-graph order itself: that is `invariants-signal-model` and `invariants-update-order`.

## Acceptance

- [ ] `packages/brumate/test/property/compiler-stages/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/compiler-stages` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: no DOM is needed, so runs are fast, but the generator must cover many language forms.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
