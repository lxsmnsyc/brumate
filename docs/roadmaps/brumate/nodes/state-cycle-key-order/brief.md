---
id: state-cycle-key-order
title: A Map or Set that holds itself keeps its order through the page state
status: todo
priority: must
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
verify: pnpm --filter brumate test property/resume-roundtrip/known-gaps
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/serial.ts
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/test/property/resume-roundtrip/known-gaps.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-resume-roundtrip
    kind: hard
    why: its it.fails tests pin the bug
---

# A Map or Set that holds itself keeps its order through the page state

## Goal

A `Map` or `Set` in the page state that reaches itself reads back in the browser with its keys and members in the original order, as `website/docs/reference-serialization.md` says shared and cyclic references are kept.

## Context

- Input: `m = new Map(); m.set(m, 1); m.set(null, 2)` reads back as `[null, m]`; `s = new Set(); s.add(s); s.add('x')` reads back as `['x', s]`. Cycles through plain objects keep their order.
- Impact: a `#for` over such a Set takes its item scopes from the changed order, so items can bind to the wrong scopes.
- Area: the seroval plugins in `runtime/serial.ts` and the state path in `runtime/server.ts`. The cause may be in seroval itself (assignments for cyclic keys are emitted after the other entries). If it is, fix it in brumate by emitting the container in order, or open an upstream issue with the agent-skills issue-author skill and record an accepted divergence in `docs/decisions.md` with the maintainer's approval.
- Found by invariants-resume-roundtrip (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` tests fail as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The three `it.fails` tests in `known-gaps.test.ts` for Map and Set order are passing `it` tests, or an accepted divergence is recorded with the maintainer's approval.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
