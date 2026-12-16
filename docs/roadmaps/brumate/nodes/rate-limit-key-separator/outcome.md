# Outcome: rate-limit-key-separator

## Built

- `counterName(key, target, bucket)` in `packages/brumate/src/runtime/rate-limit.ts` returns `JSON.stringify([key, target, bucket])`. `check` uses it for the counter of this window and of the last one. The work did not exist before.
- Test `counts a key and a target apart when they join to the same text` in `packages/brumate/test/rate-limit.test.ts`. The store-name test expects the new names.
- Patch changeset `.changeset/rate-limit-key-separator.md`. The docs do not describe the counter names, so no docs change.

## Proof

- base: a280e879, `pnpm --filter brumate test rate-limit`: 1 failed, 25 passed. Key `"a b"` on route `"c"` and key `"a"` on route `"b c"` shared a counter, and the second call threw `RateLimitError` (retry after 80 s).
- branch: same command: 26 passed.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- A custom `store` sees new counter names. Counts under the old names are not carried over, so each limit starts fresh once after the upgrade.
- rate-limit-edge-race edits the same function and must rebase on this change.

## Proposed learnings

- Build store keys from several parts with `JSON.stringify` of an array, not a joined string | a joined key can collide when a part holds the separator | packages/brumate/src/runtime | no

## Verification

- `pnpm --filter brumate test rate-limit`: 26 passed.
- `pnpm --filter brumate test`: passes except `differential-*` files, which failed under load from parallel workers (ECONNREFUSED on port 3000). `differential-1` passes alone (158 passed). No test of rate limits fails.
- `oxlint` on the two changed files: clean. `pnpm format:check` lists 22 roadmap briefs of other nodes, none of mine. `pnpm lint` (ESLint JSON parse error) and `pnpm typecheck` (needs `pnpm build` for `packages/tsc/dist` and `brumate/signals`) fail in this worktree for missing build output, with no change of mine involved.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured low.
