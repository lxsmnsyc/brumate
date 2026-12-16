---
id: state-cycle-key-order
title: A Map or Set that holds itself keeps its order through the page state
status: done
spent: 140000
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: auto
land: direct
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/serial.ts
  - packages/brumate/src/runtime/server.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
