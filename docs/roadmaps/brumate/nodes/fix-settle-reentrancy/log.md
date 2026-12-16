# Log: fix-settle-reentrancy

## 2026-12-16 proof on the base

- Base: `a280e879` (release/0.10.1, brumate 0.10.0), `updates.ts` unchanged.
- Test: `resume.test.ts`, "computes a memo of two memos once, with both of them new, when a handler reads one", with the fixture `test/render/batchingPair.brm` (`m0 = s0`, `m1 = s0`, `m2 = m0 + m1`; the handler writes `s0`, then reads `m0`).
- Command: `pnpm --filter brumate test resume.test.ts -t "computes a memo of two memos"`.
- Result on the base: fails. `runsOf('m2')` is `['m2 2 1', 'm2 2 2']`, so `m2` ran once with `m1` old.
- Result with the fix: passes. `resume.test.ts` 712 of 712; `pnpm --filter brumate test` 3849 of 3849 after `pnpm build`.

## Cause

`settle` walks the ranks of a scope. `m0` computes and writes, so `queue` adds the scope to `dirty` again. `m1` then reads `s0` through `get`, which sees `dirty.size > 0` and calls `settle` from inside the walk. The inner walk skips `m1` (taken from its bucket) and computes `m2` with `m1` old.

## Fix

`settling` holds the scope that `settle` walks. `get` does not settle that scope. A child memo still settles its parent scope, since the guard is per scope.
