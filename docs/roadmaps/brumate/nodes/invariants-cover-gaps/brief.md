---
id: invariants-cover-gaps
title: Close the gaps in the cover of the invariants
status: done
spent: 251429
priority: must
type: chore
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
verify: pnpm --filter brumate test property
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/test/property/block-machines/**
  - packages/brumate/test/property/update-order/**
  - packages/brumate/test/property/update-order-gaps/**
  - packages/brumate/test/property/resume-roundtrip/**
  - packages/brumate/test/property/compiler-stages/**
  - packages/brumate/test/property/server-streaming/**
  - packages/brumate/test/property/server-services/**
  - docs/roadmaps/brumate/nodes/invariants-inventory/**
shared: []
reserves: []
provides: []
depends_on: []
---

# Close the gaps in the cover of the invariants

## Goal

Each row of `inventory.md` names a test that fails when its statement is broken, and no comment in the property tests describes a bug that is fixed.

## Context

Found by the review of the story pull request #554 (2026-12-26), by breaking the code in a copy.

- **Statements the named test does not check.**
  - BLK-02, "never on an equal value": with the `Object.is` return of `rekey` (`branches.ts`) disabled, `key.test.ts` passes. Its key is a signal, which drops equal writes itself. Try a derived key such as `k % 2`.
  - SCP-10, "passes children on": `holder?.f ?? holder` changed to `holder` fails only an example of `resume.test.ts`.
  - BLK-15, "once per error and scope": with `reportOnce` never deduplicating, all of `block-machines` passes.
  - ORD-11: only `compiler-runtime/early-memos.test.ts` fails, and the row names `scope-lifetimes`.
  - RES-02: a new `refs` map per flush in `serializeState` (`server.ts`) fails no test. Find out whether a page can show the lost sharing.
- **Rows with a wrong cover.** CMP-08 has none. CMP-18, CMP-21 and CMP-22 name `invariants-compiler-stages`, whose outcome says it has no test for them. BLK-11 says e2e, but no windowed list is in `e2e/` or `examples/`; its guard is in `resume.test.ts`. ORD-24 does not cover the depth of a provider. The text at the top and before the end still speaks of rows without a child.
- **Properties that never run.** `update-order/graph.test.ts` skips two unless `FC_WIDE=1`, for a bug that `fix-settle-reentrancy` fixed. With `FC_WIDE=1` they pass. Run them always and remove the switch.
- **Comments on fixed bugs.** One `it.fails` is left, in `scope-lifetimes-gaps/promise-prop.test.ts`. Text such as "it.fails below", "fails today" or "Proposed fix node" is stale in `graph`, `known-gaps`, `malformed`, `streaming`, `loading`, `offscreen`, `try`, `rate-limit` and `cache`, and in the rows ORD-02, ORD-05 and SCP-05.
- **Fixed waits** that pass when they should fail under load: `update-order/support.ts` (`pause(15)`), `gate.test.ts:143`, `resume-dom.test.ts:312`, `memo-errors.test.ts:244`. Use `idle()`.
- `scope-lifetimes/**` belongs to `portal-cleanup-order`, which runs at the same time. Do not edit it. Put a new test for SCP-10 or ORD-11 in another folder, and list the stale comments of `body.test.ts` and `context.test.ts` in the outcome.
- `toRender` is copied in 7 files and `runState` in 5. Moving them to `support/` is welcome when it stays small.

## Acceptance

- [ ] For each statement above, `outcome.md` shows the break in the code and the test that now fails, or says why the row changed.
- [ ] Every row of `inventory.md` names a test that exists and checks it.
- [ ] No stale comment on a fixed bug is left outside `scope-lifetimes/`.
- [ ] The property suite runs in under 3 minutes with `--maxWorkers=2` on a quiet machine. The review measured 192 s on a loaded one. The slowest files are `lifetimes`, `graph` and `for`.
- [ ] No file under `packages/*/src` changes. A bug found gets an `it.fails` test and a report.
