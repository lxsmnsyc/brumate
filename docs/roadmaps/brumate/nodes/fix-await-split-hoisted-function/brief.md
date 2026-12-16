---
id: fix-await-split-hoisted-function
title: Functions declared before an await see names declared after it in a browser render
status: done
spent: 85929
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
shared: []
reserves: []
provides: []
depends_on: []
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

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
