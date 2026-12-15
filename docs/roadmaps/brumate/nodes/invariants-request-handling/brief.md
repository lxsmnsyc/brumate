---
id: invariants-request-handling
title: Property tests for request handling in the server runtime
status: done
spent: 490000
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
verify: pnpm --filter brumate test property/request
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/test/property/request/**
shared: []
reserves: []
provides: []
depends_on:
  - on: property-harness
    kind: hard
    why: uses the fast-check helpers
---

# Property tests for request handling in the server runtime

## Goal

Test as properties the request invariants REQ-01 to REQ-04 of `nodes/invariants-inventory/inventory.md`: cross-site requests are refused unless their origin is listed, a kept page never holds the nonce of the request that made it, a skewed request gets the skew answer, and a route answer sets one status and never leaks the message of an unsafe error. It also covers the codecs of form fields and cookies that turn request input into values.

## Context

- Source: `packages/brumate/src/runtime/server.ts` (`isCrossSite`, `keepPage`, `isSkewed`, `skewAnswer`, `safeError`, `errorAnswer`; line numbers in the inventory).
- Existing guards: `test/page-cache-nonce.test.ts`, `test/skew.test.ts`. `simplify-server-runtime` cuts in these functions, so this is its safety net.
- Form and cookie codecs (added 2026-12-14 from a test-strategy audit): `runtime/forms.ts` `parsePath`/`formatPath`, `runtime/submission.ts` `parseSubmission` and `runtime/cookies.ts` read request input and `simplify-runtime-rest` cuts in them. Properties: `parsePath(formatPath(p))` equals `p` for any path of string and index segments, and `parsePath` of any string returns a path or `undefined`, never throws; `parseSubmission` of any `FormData` returns a result or a validation failure, never throws; `parseCookies` of any header string never throws, and a cookie the runtime sets reads back to the same value.
- Method: generated requests (method, `Origin`, `Sec-Fetch-Site`, cookies, build ID, route outcome) sent through `handle`, checked against a small model of the expected answer.
- Added on 2026-12-09 from the gaps of invariants-inventory.

## Acceptance

- [ ] `packages/brumate/test/property/request/` holds the properties, each with a one-line statement of the invariant.
- [ ] `pnpm --filter brumate test property/request` passes.
- [ ] Each failure found is pinned by an `it.fails` test and listed in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

M: generated requests against one large file.

## Notes for the worker

- A counterexample is not fixed here. Write an `it.fails` test that pins it (with the seed and the shrunk input in a comment), list it in `outcome.md` as a proposed fix node (id, area, input, expected result, found result), and move on. The orchestrator adds the fix node to 0.11.0.
- Property tests use `fast-check` through the helpers of `property-harness` (`packages/brumate/test/property/support/`). Pin the seed in CI runs and print it on failure.
- Do not change files under `packages/brumate/src`. These tests must pass on the current code, so the later `simplify` story can delete code and rerun them.
- Run the suite once with the default `numRuns` and once with `FC_RUNS=2000` before the outcome. Do not loop the suite to chase a flake (see GOAL.md and the memory note on flake hunts).
