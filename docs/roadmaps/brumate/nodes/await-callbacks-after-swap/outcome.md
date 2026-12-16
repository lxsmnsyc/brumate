# Outcome: await-callbacks-after-swap

## Built

- `fillRange` in `packages/brumate/src/runtime/client/waits.ts`: when the boundary holds its body (`own.w`), the rest goes into the range with a plain `insertBefore` of its nodes (`toNodes`, which now takes `near` for the foreign-content check). The insert of the whole body scans the markup, so `$client` callbacks start after the swap, and never for a body that the block dropped.
- Tests in `packages/brumate/test/resume.test.ts` (two), fixtures `awaitCallbackHost.brm` and `AwaitCallbackKid.brm` in `test/render`, and a skip entry in `test/differential/data.ts`.
- Patch changeset `.changeset/await-callbacks-after-swap.md`.
- `countLoads` of loading-reopen is untouched.

## Proof

- base: 827aa79c, `npx vitest run test/resume.test.ts -t "callbacks of a body that waits|no \$client callback for a body"`: 2 failed, `expected [ 'callback ada1' ] to deeply equal []`.
- branch: same command, 2 passed.

## Deviations

- The brief says the `late` property checks when callbacks run. That move is the orchestrator's (Patch 0.10.1 section).

## Stubs left

- None.

## Gotchas

- Held bodies now rely on the insert of the outer body to scan, index and `watchTitles` the rest. `take` already calls `markCloned()` for that.
- A new render fixture whose loads only a test settles goes in the skip list of `test/differential/data.ts`.

## Proposed learnings

- Markup that goes into a held range must not go through `insertHTML` | `insertHTML` scans and starts `load` callbacks | packages/brumate/src/runtime/client | no

## Verification

- `pnpm --filter brumate test`: all pass apart from `differential-*` ECONNREFUSED on port 3000 while other workers ran (differential-1 passes alone) and `skill.test.ts` before `pnpm build` (passes after).
- `npx oxlint` (only old warnings), `npx oxfmt --check`, `pnpm typecheck`: pass.
- `pnpm bench --only brumate --scenario todos`: base 33.7 kB gzip client JS in dist, branch 33.6 kB; JS before load 14.8 kB both. Noise level, no growth.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
