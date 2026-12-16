---
id: rate-limit-edge-race
title: Rate limits hold their bound at a window edge with a slow store, and the docs state it
status: done
spent: 75602
priority: should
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
  - packages/brumate/src/runtime/rate-limit.ts
  - website/docs/security.md
  - website/docs/reference-security.md
shared: []
reserves: []
provides: []
depends_on:
  - on: rate-limit-key-separator
    kind: hard
    why: same file, rate-limit.ts
---

# Rate limits hold their bound at a window edge with a slow store, and the docs state it

## Goal

The rate limiter admits at most `2 * max - 1` calls in any span of one window, also when the store is slow at a window edge, and the docs say that bound.

## Context

- Input: max 1, window 1000 ms; call 1 at 999 ms with its count landing 4 turns late; call 2 at 1000 ms reads the last window as empty and passes. Two calls in 1 ms. Seed and shrunk input in the `it.fails` comment.
- The weighted sliding-window counter admits at most `max` per aligned window and up to `2 * max - 1` in a span of one window; that is the normal bound of this counter. The docs promise only that an edge burst does not get through. Add the bound to the security docs and the doc comment of `rateLimit`, for example: "A burst of `max` at the end of one window can be followed by up to `max - 1` calls early in the next, so up to `2 * max - 1` calls in any span of one window. A single aligned window never admits more than `max`." Name the effect on the `strict` preset.
- `rate-limit.ts` is also touched by a private fix; land after it if both are open, and rebase.
- Found by invariants-server-services (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The `it.fails` edge-race test in `rate-limit.test.ts` is a passing `it`.
- [ ] The security docs and the doc comment of `rateLimit` state the bound.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
