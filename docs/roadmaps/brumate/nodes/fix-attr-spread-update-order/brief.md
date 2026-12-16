---
id: fix-attr-spread-update-order
title: Attribute and spread updates keep markup order
status: done
spent: 153000
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: commit
land: direct
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/codegen/client.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Attribute and spread updates keep markup order

## Goal

When an element mixes computed attributes and spreads, every update writes the result of all its writers in markup order: a later attribute wins, and `class` adds to the others.

## Context

- Doc: `website/docs/components.md` ~80 (attributes apply in their order, so a later one wins; a `class` adds to the others).
- Inputs, resumed page: `<div title=(a>0?'x':'x') {...rest} class="x">` with `rest.title='z'`, click `a++`: expected `title="z"`, found `"x"`. `<div class=(a>0?'x':'x') {...(a>0?{class:'y'}:{})}>` after `a++`: expected `"x y"`, found `"y"`; also with a computed class of a constant.
- Cause: in `codegen/client.ts`, the update of a plain value attribute (~1414-1431) emits `$$b.attr(name, expr)` and ignores a later spread except for `class`; the spread update (~1382-1403) merges only `static`, `spread` and `computed` attributes, so a value attribute like `class=(...)` is not merged. `plan.ts` (~404-418) already reads the spreads when a sibling changes.
- Fix: one ordered merge for every update of such an element, including value attributes.
- Found by compiler-runtime-oracle (2026-12-16), confirmed by a fresh review that read the compiled output. Prove the bug first: the `it.fails` test in `property/compiler-runtime/stale-reads.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`. Snapshot diffs in `test/fixtures` and `test/render` must be explained in `outcome.md`.

## Acceptance

- [ ] The two `it.fails` pins in `stale-reads.test.ts` are passing `it` tests.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm --filter website check:samples` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
