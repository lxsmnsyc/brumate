# Log

- 2026-12-16 proof on base 52519517: added the test "returns a record or undefined for any header" to `packages/brumate/test/devtools-calls.test.ts`. `pnpm --filter brumate test devtools-calls.test.ts` failed (`decodeServerRecord('0')` returned `0`). After the fix it passes (9 of 9).
