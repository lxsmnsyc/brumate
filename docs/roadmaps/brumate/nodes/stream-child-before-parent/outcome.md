# Outcome: stream-child-before-parent

## Built

- A `#loading` body that is inside another streamed body is sent after the template of that body. `Boundary` has `parent`, `sent` and `release` in `packages/brumate/src/runtime/server.ts`.
- Test `#try with a streamed body` in `packages/brumate/test/render.test.ts`, fixture `packages/brumate/test/render/streamChildFirst.brm`.
- Patch changeset `.changeset/stream-child-after-parent.md`.

## Proof

- base: 59bb0e69, `npx vitest run test/render.test.ts -t "streamed body"`: fails, `b-l="0.0.0"` is sent before `b-l="0.0"`.
- branch: the same command passes.

## Deviations

- The fixture has no chained memo (`await` of another memo). The browser render of the differential test does not wait for it, and the bug shows without it.

## Stubs left

- None.

## Gotchas

- A parent that never settles holds its children. Every path of the stream (sent, skipped, failed, cancelled) calls `boundary.release()`.
- The `it.fails` pin STR-06 on `feat/invariants` becomes a plain `it` when `main` merges in. The pinned input has a chained memo.

## Proposed learnings

- None.

## Verification

- `npx vitest run` in `packages/brumate`: 131 files, 3901 tests pass.
- `npx oxlint`, `npx oxfmt --check` on the changed files: clean (one existing shadow warning at server.ts:1408). `pnpm typecheck`: pass.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
