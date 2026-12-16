---
id: fix-await-memo-read-in-memo
title: A memo that awaits reads earlier memos as values in a browser render
status: done
spent: 108791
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
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/codegen/markup.ts
  - packages/brumate/src/codegen/render.ts
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
