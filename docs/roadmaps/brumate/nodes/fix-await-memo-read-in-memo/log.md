# Log

- 2026-12-16, base d04823af (release/0.10.1): added the test `gives a memo that awaits the value of an earlier memo it reads` in `packages/brumate/test/resume.test.ts` with fixtures `ReadAwaitedMemo.brm` and `readAwaitedMemoHost.brm` (`first = $memo(await loadUser(41))`, `second = $memo(await loadUser(Number(first.name.slice(3)) + 1))`).
- Command: `pnpm exec vitest run test/resume.test.ts -t "value of an earlier memo"` in `packages/brumate`.
- Result on base: fails. `TypeError: Cannot read properties of undefined (reading 'slice')` from the compiled render, `$$b.renderMemo(async () => (await loadUser(Number(first.name.slice(3)) + 1)))`; the test times out.
- Cause: in `codegen/patch.ts` the render rewrites a read of a memo to `$$b.readMemo` only for the memos of `held`, and a memo with `await` is never in `held` (it is a promise, which holds its error). So `first` stayed the handle.
- First try: rewrite all memo reads in an awaiting memo to `$$b.readMemo(first)`. The read threw `NotReady` inside the async body, which rejects the promise; `pend` catches only a sync throw. The test timed out.
- Fix: the read in the body of an awaiting memo is `(await first, $$b.readMemo(first))`, except inside a nested function. Result: passes.
- Follow-up (coordinator): two more tests in `resume.test.ts`, run with `-t "earlier (awaited )?memo it reads"`.
  - `... it reads in a callback` (`ReadAwaitedMemoNested`, ids 51, 52, a `.map` body reads `first`): fails on d04823af and on the first fix commit (NotReady rejects the promise; timeout). Passes after.
  - `gives a memo without await the value of an earlier awaited memo it reads` (`ReadAwaitedMemoPlain`, id 61, `label = $memo(first.name.toUpperCase())`): fails on both (`TypeError ... reading 'toUpperCase'`, a plain `memoNow(first.name...)` on the handle). Passes after.
- Fix 1: a memo with `await` waits for every memo it reads before its body runs: `renderMemo(async () => (await first, await load(... readMemo(first) ...)))`. All reads are plain `readMemo`. This replaces the inline `(await m, readMemo(m))`.
- Fix 2: in `heldMemos`, a plain memo that reads a memo with `await` (or such a memo) is held, never settled, so it is a `renderMemo` that `pend` computes again once the memo settles. Its reads of memos with `await` are `readMemo`.
- Runs: `resume.test.ts` 717 passed, `test/differential` 639 passed, rest of the suite passed (one postcss test flaked once and passed alone).
