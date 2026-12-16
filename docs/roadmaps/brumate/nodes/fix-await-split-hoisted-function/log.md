# Log

- 2026-12-16, base e580e5b8 (release/0.10.1): added the test `lets a function declared before the await use a name declared after it` in `packages/brumate/test/resume.test.ts` (fixtures `WaitHoisted.brm`, `waitHoistedHost.brm`).
- Command: `pnpm exec vitest run test/resume.test.ts -t "declared before the await"` in `packages/brumate`.
- Result on base: fails (timeout, the page never shows the user). The compiled render has `function setCount(value) { count = value }` outside the `$$b.wait` callback and `let count` inside it, so `setCount(5)` throws `ReferenceError`.
- Result with the fix: passes. The function is emitted at the start of the callback.
- Second test `moves a function that uses a moved function and a name of a later await` (fixtures `WaitHoistedTwo.brm`, ids 51 and 52): the name is declared after the second await, and a second function uses the first.
- Follow-up (coordinator): `const inc = () => count++` before the await. Test `moves an arrow function declared before the await that uses a name declared after it` (fixtures `WaitHoistedArrow`, id 61). With `lateFunctions` disabled (the base behavior): fails (timeout, ReferenceError). With the fix: passes.
- Shadow test (`WaitHoistedShadow`, id 71): a parameter named like a later signal. The function stays and runs before the await (`doubled` is 8). Passes. The scan now uses the analysis (`site.reads`, `writes`, `calls`), which resolves scopes.
- Known gap, `it.fails` test `moves a variable function that code before the await reads (known gap)` (`WaitHoistedEarly`, id 81): `inc;` before the await reads the variable, so it stays and `inc()` after the await still throws. Not guessed.
- Checks: `resume.test.ts` 722 passed + 1 expected fail. `test/differential` alone: 645 passed. Rest of the package: 2528 passed (one earlier flake, passes on rerun). oxlint 0 errors, oxfmt clean, typecheck clean.
