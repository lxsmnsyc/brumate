# Log

- Base: 95bf5a44 (release/0.10.1). Test "reads a cookie named like a member of Object.prototype" added to packages/brumate/test/cookies.test.ts.
- `pnpm --filter brumate test cookies.test.ts` on the base: 1 failed, 12 passed. `cookies.toString` was a function, not `'x'`.
- After the fix: all pass.
- Full `pnpm --filter brumate test`: non-differential 125 files / 3217 tests pass; differential rerun alone 5 files / 634 tests pass (the first run hit ECONNREFUSED on port 3000 from parallel workers).
