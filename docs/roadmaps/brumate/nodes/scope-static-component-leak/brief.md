---
id: scope-static-component-leak
title: A closed block destroys the static components the browser rendered in it
status: todo
priority: should
type: fix
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes/context
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/client/blocks.ts
  - packages/brumate/src/runtime/client/scopes.ts
  - packages/brumate/test/property/scope-lifetimes/context.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-scope-lifetimes-await
    kind: hard
    why: its it.fails test pins the bug
---


# A closed block destroys the static components the browser rendered in it

## Goal

A component with no signal, event or binding that the browser renders in a block loses its scope when the block closes, so reopening a block does not grow `scopes`.

## Context

- Inventory SCP-05: a closed block destroys the components it rendered. Found: such a component keeps its scope in `scopes`; each open leaks one more scope and its slots. Slow memory growth on a long-lived page.
- Cause: `destroyNodes` (`scopes.ts` ~205) finds scopes through `b-b`, comment markers and `templateNodes`. This component has none, and the `#if` has no scope of its own; its scope is only in `host.owned`. `removeBlock` selects block-scope children by `kinds`.
- Likely fix: record the scopes made during the branch render (`rendered` in `blocks.ts` ~43 already collects them) and pass them as `extra` to `destroyNodes`. A compiler marker would add bytes to every page; prefer the runtime route. Cleanups still run children first (decisions.md).
- Found by invariants-scope-lifetimes-await (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.
- Size: the file is in the client runtime. Report the todos gzip size with `pnpm bench --only brumate --scenario todos` (budget within 0.3 kB).

## Acceptance

- [ ] The `it.fails` test in `context.test.ts` is a passing `it`, and a property opens and closes such a block many times with `scopes.size` constant.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] The todos gzip size is in `outcome.md`.
- [ ] A patch changeset for `brumate`.
