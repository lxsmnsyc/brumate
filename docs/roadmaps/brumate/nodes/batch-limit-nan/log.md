# Log

## Proof on the base

- Base: `304bf708` (release/0.10.1 line).
- Test: "throws at creation for a limit that is not a positive integer" in `packages/brumate/test/batch.test.ts`.
- Command: `pnpm --filter brumate test batch.test.ts`
- Before the fix: fails, `batched` returned a function for `limit: NaN`.
- After the fix: passes, 6 tests.
