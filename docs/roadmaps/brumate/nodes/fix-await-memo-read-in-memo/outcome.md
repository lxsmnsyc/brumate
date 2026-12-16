# Outcome: fix-await-memo-read-in-memo

## Built

- `packages/brumate/src/codegen/patch.ts`, in a render:
  - A memo with `await` waits for each memo that it reads, anywhere in its body (also in a `.map` callback), before the body runs: `renderMemo(async () => (await first, await load(...)))`. Its reads are plain `$$b.readMemo`, so they give the value or throw the error of the memo.
  - A memo without `await` that reads a memo with `await` (and a memo that reads that one) is held and never settled, so it is a `renderMemo` that computes again once the memo settles. Its read of the awaited memo is `$$b.readMemo`.
- Tests in `packages/brumate/test/resume.test.ts`, fixtures `ReadAwaitedMemo`, `ReadAwaitedMemoNested`, `ReadAwaitedMemoPlain` (each with a `...Host.brm`). The three are in the skip list of `test/differential/data.ts` (their loads only a test settles).
- Patch changeset `.changeset/await-memo-read-in-memo.md`.

## Proof

- base d04823af, `pnpm exec vitest run test/resume.test.ts -t "earlier (awaited )?memo it reads"` in `packages/brumate`: all three tests fail (TypeError on the handle, or NotReady in the promise and a timeout).
- branch: same command: passes. Pages show `ada41 ada42`, `ada51 ada52` and `ADA61`, no error event.

## Deviations

- The `it.fails` pin and `load-starts.test.ts` are not on this branch. The orchestrator flips them after the merge into `feat/invariants`.
- The brief named `markup.ts` and `render.ts`; the cause is in `patch.ts`, where reads of memos are rewritten.
- No snapshot changed: no fixture has such a memo. An early version that read awaited memos in markup too changed two snapshots (`codegen.test.ts` await, `render.test.ts` loading); the filter now applies to memo sites only.

## Stubs left

- None.

## Gotchas

- `pend` catches `NotReady` only from a sync compute. A throw inside an async body rejects its promise.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: `resume.test.ts` 717 passed, `test/differential` 639 passed, the rest passed (one postcss test flaked once, passes alone). Earlier runs failed on ECONNREFUSED port 3000 from other workers.
- `npx oxlint` on changed files: no error, existing warnings only. `npx oxfmt --check`: clean. `pnpm typecheck`: clean.
- Size: client runtime not changed (compile-time change in the render module of components with such memos), so no todos bench. Not run: `pnpm --filter website check:samples`, since no docs changed.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium: memos that read a memo with `await` now compute through `pend`, as other held memos do.
