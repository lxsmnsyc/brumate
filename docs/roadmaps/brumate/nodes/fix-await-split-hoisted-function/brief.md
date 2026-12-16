---
id: fix-await-split-hoisted-function
title: Functions declared before an await see names declared after it in a browser render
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
size: S
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test property/compiler-runtime/load-starts
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/codegen/markup.ts
  - packages/brumate/test/property/compiler-runtime/load-starts.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: compiler-runtime-oracle
    kind: hard
    why: its it.fails test pins the bug
---


# Functions declared before an await see names declared after it in a browser render

## Goal

In a component rendered by the browser, a function declared before an `await` can use a name declared after it, as in the server render and in plain JavaScript.

## Context

- Input: `function set0(v){ q0 = v }`, `const u0 = await $memo(load(q1))`, `let q0 = $signal(0)`, `set0(0)`. The browser render shows nothing: `ReferenceError: q0 is not defined`. The server accepts the page.
- Cause: `splitAtAwait` (`markup.ts` ~1596-1625) hoists only the awaited memo as `let` (~1586-1590); every declaration after the `await` lives inside the `$$b.wait` callback, so a function declared before it cannot see them. Wider than signals: any name declared after the `await`.
- Fix: hoist the declarations after the `await` (as `let` without value) out of the callback, or move function declarations into the callback with the names they use. Lands after `fix-await-memo-wait-slot` (same file).
- Found by compiler-runtime-oracle (2026-12-16), confirmed by a fresh review that read the compiled output. Prove the bug first: the `it.fails` test in `property/compiler-runtime/load-starts.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`. Snapshot diffs in `test/fixtures` and `test/render` must be explained in `outcome.md`.

## Acceptance

- [ ] The `it.fails` pin is a passing `it`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm --filter website check:samples` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.
