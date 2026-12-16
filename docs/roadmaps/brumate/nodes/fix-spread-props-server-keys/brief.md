---
id: fix-spread-props-server-keys
title: A resumed spread prop drops a name the server spread
status: done
spent: 523000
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
  - packages/brumate/src/runtime/client/props.ts
  - packages/brumate/src/runtime/server.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# A resumed spread prop drops a name the server spread

## Goal

After resume, a spread of props onto a component that drops a name the server rendered sets that prop to undefined, as the comment of `spreadProps` and inventory ORD-18 say.

## Context

- Input: the server renders `{...extra}` with `{a: 0}`; a click sets `{b: 1}`, then `{}`. Expected `a` undefined once dropped; found `a` stays 0 forever.
- Documented pattern: `website/docs/components.md` ~81, `{...(open ? rest : {})}`, breaks whenever the server rendered `rest` and a click drops it.
- Cause: `spreadKeys` (`props.ts` ~17) starts empty after resume, so only names from browser updates are known.
- Fix: send or derive the names of the server spread, or on the first update clear every key not set after the spread. Weigh the page state cost against the client size.
- After the fix, generate the initial spread in `spread.test.ts` (today it starts empty) and turn the pin into a plain property.
- Found by invariants-update-order-gaps (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test in `property/update-order-gaps/spread.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] The `it.fails` pin is a passing `it`, and the generated property starts from a generated server spread.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
