# Log: fix-attr-spread-update-order

- 2026-12-16 base f770e8a9 (release/0.10.1). Added two tests to `packages/brumate/test/resume.test.ts` (fixtures `SpreadOrderTitle.brm`, `spreadOrderTitlePage.brm`, `spreadOrderClass.brm`).
- Command: `pnpm --filter brumate test resume.test.ts -t "after an attribute|class of an attribute"`.
- Result on base: both fail. Title: `expected 'x' to be 'z'`. Class: timeout, the class stays `y` and never becomes `x y`.
- Result on branch: both pass.
- `pnpm --filter brumate test`: 3924 pass; `style-files-postcss` failed once under load and passed alone. `test/view-transitions` needed `pnpm build` first (dist).
- Review fix: probe `title=(new Promise(...)) {...(n===1?{title:'t'}:{})}` gave p, t, null on the first commit. Test `writes a promise attribute again when a later spread drops the same key` (fixture `SpreadOrderPromise.brm`) fails there (title null) and passes now. Cause: a value attribute without a slot had no code in the merge, and a promise one was left out. Fix: `plan.ts` reads such attributes in the browser, and `client.ts` merges promise ones and picks `fillAttrs`.
