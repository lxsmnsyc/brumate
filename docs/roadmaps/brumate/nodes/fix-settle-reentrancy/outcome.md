# Outcome: fix-settle-reentrancy

## Built

- `settle` in `packages/brumate/src/runtime/client/updates.ts` sets `settling` to the scope it walks (restored in `finally`), and `get` skips `settle` for that scope.
- Test `computes a memo of two memos once...` in `packages/brumate/test/resume.test.ts`, with `packages/brumate/test/render/batchingPair.brm`.
- Patch changeset `.changeset/settle-reentrancy.md`.

## Proof

- base: `a280e879`, `pnpm --filter brumate test resume.test.ts -t "computes a memo of two memos"` fails: `m2` runs as `m2 2 1` then `m2 2 2`.
- branch: same command passes (`m2 2 2` once). Whole `resume.test.ts` 712 of 712.

## Deviations

- The `it.fails` pins and `flat: true` of feat/invariants are not ported, as the brief's patch section says. The orchestrator flips them on the merge.

## Stubs left

- None.

## Gotchas

- The old comment said the order of memos in `settle` does not matter, because a memo settles the others through `get`. That was the cause of the bug. Rank order now decides.
- `pnpm --filter brumate test` needs `pnpm build` first in a fresh worktree (tsc, vite and view-transitions tests use dist).

## Proposed learnings

- A read inside a drain or settle walk must not start a second walk of the same scope | the inner walk skips the memo in progress | packages/brumate/src/runtime/client | yes (the new test)

## Verification

- `pnpm --filter brumate test`: 130 files, 3849 tests pass (after `pnpm build`).
- `pnpm lint`: pass (existing warnings). `pnpm typecheck`: pass.
- `pnpm format:check`: my files pass. It reports 22 roadmap brief files, which are not mine (the brief of this node among them, unchanged).
- Size: `pnpm bench --only brumate --scenario todos`, JS before `load` gzip 15,046 B on the branch against 15,025 B on the base (+21 B), emitted client JS gzip 34,121 B against 34,100 B. Within the 0.3 kB budget. The numbers in docs/performance.md are from 2026-10 and are stale, so base was measured in the same run.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low. The guard only skips a nested walk of the same scope.
