# Log

## Proof on the base

- Base: `95bf5a44` (release/0.10.1).
- Test: "does not join a run that started before revalidate" in `packages/brumate/test/cache.test.ts`.
- Command: `pnpm --filter brumate test cache.test.ts`
- Before the fix: fails, `expected 1 to be 2`. The second call joined the run that began before `revalidate('t0')`.
- After the fix: passes, 21 tests in the two cache files.
- A first version of the test released the first run at once and passed on the base, since the first run had ended before the second call looked for it. The test now waits one timer turn first.
