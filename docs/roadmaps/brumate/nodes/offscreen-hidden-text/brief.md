---
id: offscreen-hidden-text
title: Top-level text of a hidden #offscreen body stays empty when a write reaches it
status: done
spent: 81089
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
  - packages/brumate/src/runtime/client/branches.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Top-level text of a hidden #offscreen body stays empty when a write reaches it

## Goal

In an `#offscreen` body that the browser rendered, the top-level text stays empty while the body is hidden, also when a write reaches it, and shows the current value when the body shows again. A server-rendered body already works.

## Context

- Contract: `website/docs/control-flow.md` ("Text at the top level is emptied") and `website/docs/reference-blocks.md` about line 45.
- Area: `offscreen` in `runtime/client/branches.ts`. Compare the browser-rendered path with the server-rendered one.
- Shares `branches.ts` with loading-reopen; they run one after the other.
- Found by invariants-block-machines (2026-12-16); a fresh review reproduced it. Read that node's outcome for the input.
- Prove the bug first: the `it.fails` test fails as a plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.
- `client/**` and `boot.ts` are size-critical: report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) against a fresh base build. Budget 0.3 kB.

## Acceptance

- [ ] The `it.fails` test `offscreen-hidden-text-update` is a passing `it`.
- [ ] `pnpm --filter brumate test` passes; snapshot diffs are explained in `outcome.md`.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
