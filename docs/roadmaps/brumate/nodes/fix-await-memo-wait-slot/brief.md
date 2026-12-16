---
id: fix-await-memo-wait-slot
title: Each awaited memo of a browser render waits on its own slot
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
verify: pnpm --filter brumate test property/compiler-runtime/load-starts
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/codegen/markup.ts
  - packages/brumate/src/runtime/client/waits.ts
  - packages/brumate/test/property/compiler-runtime/load-starts.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: compiler-runtime-oracle
    kind: hard
    why: its it.fails test pins the bug
---


# Each awaited memo of a browser render waits on its own slot

## Goal

Two or more `await $memo(...)` in a component rendered by the browser each show their own value.

## Context

- Input: `const u0 = await $memo(load(q0 + 1)); const u1 = await $memo(load(q0 + 0))`, browser render. Expected `v1` and `v0`; found `v1` twice. Server and resumed pages are right. Doc: `website/docs/async-data.md` ~478, ~483.
- Cause (proved): `markup.ts` ~1604-1606 gives every memo with no slot `at = slots.length`, so both waits compile to `$$b.wait($$s1, [...], 0, ...)`; `waits.ts` ~428-430 takes `scope.s[slot]`, which the earlier wait stored. The same pattern is at `markup.ts` ~1500 (`awaitMarkup`).
- Fix: give each slotless memo its own index, or make `wait` not read `s[slot]` for a wait that is not an update.
- Then remove the skip in `load-starts.test.ts` that compares the browser view only for pages with at most one load.
- Found by compiler-runtime-oracle (2026-12-16), confirmed by a fresh review that read the compiled output. Prove the bug first: the `it.fails` test in `property/compiler-runtime/load-starts.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`. Snapshot diffs in `test/fixtures` and `test/render` must be explained in `outcome.md`.

## Acceptance

- [ ] The `it.fails` pin is a passing `it`, and `load-starts.test.ts` compares the browser view for every page.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm --filter website check:samples` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.
