# Log: for-repeated-key-update

- 2026-12-16 base e580e5b8 (release/0.10.1). Command: `pnpm vitest run test/resume.test.ts -t "repeated keys"` in `packages/brumate`, with `lists.ts` as on the base. Result: 5 of 6 tests fail (growing, shrinking, dropping a copy, mixed keys, browser-rendered first list); the same-list case on a resumed page passed because the old rows stayed. Rows pile up or stay, as the brief says.
- Same command with the fix: 7 passed.
- Size: `pnpm bench --only brumate --scenario todos`, JS before load 14.7 kB gz on the base, 14.8 kB gz with the fix.
