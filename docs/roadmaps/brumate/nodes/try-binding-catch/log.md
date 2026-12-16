# Log

- Base: d6162adf (release/0.10.1). Added test `catches the error of a binding that throws on an update, with no other browser code in the #try` in `packages/brumate/test/resume.test.ts` with fixture `test/render/tryBindingThrow.brm`.
- Proof on base: `pnpm --filter brumate test resume.test.ts -t "no other browser code"` fails (the update throws `Error: bad-2` to `brumate:error`, `.caught` never shows, test times out after 5000 ms).
- After the fix the same command passes. Full `pnpm --filter brumate test`: 130 files, 3864 tests pass, no snapshot changed.
- First try counted props too. It broke 7 tests (CatchLeak fixture, "ships nothing for a #try that only passes a prop into a call"), which decide that a prop passed into a call is not client code. Props are excluded.
