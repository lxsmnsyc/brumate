---
id: fix-await-memo-read-in-memo
title: A memo that awaits reads earlier memos as values in a browser render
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
  - packages/brumate/src/codegen/render.ts
  - packages/brumate/test/property/compiler-runtime/load-starts.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: compiler-runtime-oracle
    kind: hard
    why: its it.fails test pins the bug
---


# A memo that awaits reads earlier memos as values in a browser render

## Goal

In a component rendered by the browser, `$memo(await f(u0...))` that reads an earlier memo `u0` gets the value of `u0`, never its handle.

## Context

- Input: `u0 = $memo(await load(...))`, `u1 = $memo(await load(Number(u0.name.slice(1))))`, browser render. Found: `u1 = $$b.renderMemo(async () => await load(Number(u0.name.slice(1))))`; the read of `u0` is not rewritten, so `u0.name` is undefined (TypeError). Doc: `website/docs/async-data.md` ~49 (a memo that reads a loading memo gets its value).
- Cause: the read rewrite for memos inside memo bodies in render mode, not the split at `await` (the `await $memo(...)` form takes the split path and works). Find the exact place in the render codegen (`markup.ts` memo emission or `render.ts`).
- Found by compiler-runtime-oracle (2026-12-16), confirmed by a fresh review that read the compiled output. Prove the bug first: the `it.fails` test in `property/compiler-runtime/load-starts.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`. Snapshot diffs in `test/fixtures` and `test/render` must be explained in `outcome.md`.

## Acceptance

- [ ] The `it.fails` pin is a passing `it`, and the generator of `load-starts.test.ts` includes a memo that reads an earlier loading memo.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm --filter website check:samples` pass.
- [ ] The todos gzip size is in `outcome.md` (`pnpm bench --only brumate --scenario todos`, budget within 0.3 kB).
- [ ] A patch changeset for `brumate`.
