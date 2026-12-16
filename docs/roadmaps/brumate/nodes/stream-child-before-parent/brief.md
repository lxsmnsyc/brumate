---
id: stream-child-before-parent
title: A streamed body is sent after the body that holds its marker
status: done
spent: 76000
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
  - packages/brumate/src/runtime/server.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# A streamed body is sent after the body that holds its marker

## Goal

A streamed `#loading` body always goes out after the template of the body that holds its marker, so its swap finds the marker and the body shows.

## Context

- Input: every gate open before the render. A `#try` body 0 holds a plain `#loading` body 1 and a `#try` body 3. Body 1 holds a `#try` body 2 that opens a block and then throws.
- Expected: body 1 shows, with the catch of body 2. Found: the template of body 1 is sent before the template of body 0, so its swap does nothing and body 1 keeps its fallback `wait1`. Without the throw the page sends no templates at all.
- Oracle: `docs/decisions.md` on `#loading` order and swaps; the DOM model `expectPage` in `streaming.test.ts`.
- Area: the order of streamed bodies in `runtime/server.ts` (`partsStream`). The seed and shrunk input are in the `it.fails` comment.
- Found by invariants-server-streaming (2026-12-16). Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The pinned `it.fails` test for this shape in `streaming.test.ts` is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
