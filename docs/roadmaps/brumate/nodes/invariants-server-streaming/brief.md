---
id: invariants-server-streaming
title: Property tests for server rendering order and streaming
status: done
spent: 475000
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
verify: pnpm --filter brumate test property/server-streaming
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/server-streaming/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers
---

# Property tests for server rendering order and streaming

## Goal

Test as properties the server invariants that `runtime/server.ts` relies on: the scope IDs of `#loading` and `#defer` bodies do not depend on the order in which data arrives, streamed output equals the in-order output after the swaps run, each memo loads once per request, and an error or abort in one body does not change the others. It also covers the HTML escaping the server applies to every string it writes.

## Context

- Source: `packages/brumate/src/runtime/server.ts` (5k lines: rendering, memos, streaming, state records, request handling), `docs/decisions.md` lines on `#loading` order and the numbering of boundary scopes (`5.0`), `inOrder` for crawlers.
- Existing guards: `test/order.test.ts` (loading and deferred pages), `test/render.test.ts`, `test/state-dedupe.test.ts`, `test/server-on-error/`. `simplify` will cut in `server.ts`, so this is the safety net for it.
- Escaping (added 2026-12-14 from a test-strategy audit): `runtime/html.ts` `escape` and `escapeAttribute` take untrusted strings, and no test generates them. Properties: the output of `escape` holds no `<` and no `&` that does not start an entity it wrote; the output of `escapeAttribute` holds no `"` and no `<`; an HTML parser (happy-dom) reads both back to the input string, in text and in a double-quoted attribute, for any string including lone surrogates and `\u0000`. `mergeAttributes`: merging with an empty set changes nothing, and `class` and `style` values of both sides survive.
- Method: pages with generated trees of `#loading`, `#defer` and `await $memo` whose promises resolve in a generated permutation with generated delays (fake timers). Compare the stream with the `inOrder` render: same state records, same scope IDs, same final DOM after applying the swap scripts in happy-dom.

## Acceptance

- [ ] `packages/brumate/test/property/server-streaming/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/server-streaming` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: permutation-driven async tests with fake timers on the largest runtime file.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
