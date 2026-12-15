---
id: await-callbacks-after-swap
title: $client callbacks of an awaiting component run after its body is in the page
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
verify: pnpm --filter brumate test property/scope-lifetimes/late
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/waits.ts
  - packages/brumate/test/property/scope-lifetimes/late.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes-await
    kind: hard
    why: its it.fails tests pin the bug
---


# $client callbacks of an awaiting component run after its body is in the page

## Goal

The `$client` callbacks and effects of a component waiting at `await $memo` run after its body is swapped into the page, and never for a body the block dropped.

## Context

- Doc: `website/docs/async-data.md` ~478 (effects and `$client` callbacks after the swap) and the `$client` text of `website/docs/effects.md` (~249).
- Found: the callback runs when its own memo settles, before the body is in the page, and also for a body the block dropped; it gets its `down` when the last memo settles. A callback that touches the DOM fails or writes to nodes that are not shown.
- After the fix, move the check into the `late` property (it does not check when `up` runs today). `loading-reopen` also owns `waits.ts`: land after it.
- Found by invariants-scope-lifetimes-await (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.
- Size: the file is in the client runtime. Report the todos gzip size with `pnpm bench --only brumate --scenario todos` (budget within 0.3 kB).

## Acceptance

- [ ] The two `it.fails` tests in `late.test.ts` are passing `it`, and the `late` property checks when callbacks run.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
