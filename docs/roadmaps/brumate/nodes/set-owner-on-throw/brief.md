---
id: set-owner-on-throw
title: A component that throws before createScope does not leave its owner set
status: todo
priority: could
type: fix
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes-gaps/browser-made
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/components.ts
  - packages/brumate/test/property/scope-lifetimes-gaps/browser-made.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes-gaps
    kind: hard
    why: its outcome records the finding
---


# A component that throws before createScope does not leave its owner set

## Goal

If a child component throws before `createScope`, the next component with a module still gets the right owner.

## Context

- Found by the review of invariants-scope-lifetimes-gaps (2026-12-16), by reading the code: `components.ts` ~60 and ~79 call `setOwner(parent)` then `Child(props)`. If `Child` throws before its `createScope`, the module-level `owner` stays set and the next component with a module gets the wrong owner. Rare, since `createScope` is the first call in compiled output.
- Prove it first with a test that throws before `createScope`; record it in `log.md`.
- Fix: clear `owner` in a `finally` in the callers. Keep SCP-15: for a module-less scope the owner waits for the next component.

## Acceptance

- [ ] A test throws in a child before `createScope` and checks the owner of the next component.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
