# Log

- 2026-12-16, base c6134d01 (release/0.10.1): added the test `shows the value of each of two awaited memos that no update reads` in `packages/brumate/test/resume.test.ts` with fixtures `WaitTwoConst.brm` and `waitTwoConstHost.brm`.
- Command: `pnpm exec vitest run test/resume.test.ts -t "two awaited memos that no update"` in `packages/brumate`.
- Result on base: fails. The page shows `ada21 ada21` (expected `ada21 ada22`). The compiled render has `$$b.wait($$s1, [$$w_first], 0, ...)` and `$$b.wait($$s1, [$$w_second], 0, ...)`.
- Result with the fix: passes. The second wait is `$$b.wait($$s1, [, $$w_second], 1, ...)`.
- `awaitMarkup` path: test `shows the value of each of two memos that the markup awaits and no update reads` (fixtures `WaitTwoMarkup.brm`, `waitTwoMarkupHost.brm`, ids 31 and 32). On the base markup.ts (c6134d01): fails (timeout; the compiled render has `$$b.wait($$s1, [second], 0, ...)` after `[first], 0`, so the bug reaches this path too). With the fix: passes (slots 0 and 1).
