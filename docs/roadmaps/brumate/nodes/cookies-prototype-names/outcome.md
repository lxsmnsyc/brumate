# Outcome

`parseCookies` now returns a null-prototype object. A cookie named `toString`, `constructor` or `hasOwnProperty` is read, and a missing cookie of such a name is `undefined`. `__proto__` is dropped by an explicit check, since on a null-prototype object it would otherwise become an own key. The first cookie of a name still wins. The result type stays `Record<string, string>`.

## Acceptance

- [x] The prototype-named cookies read back; `__proto__` is still dropped (test in `packages/brumate/test/cookies.test.ts`). Flipping the `it.fails` pin on `feat/invariants` moves to the orchestrator.
- [x] `pnpm --filter brumate test`, `pnpm typecheck`, oxlint and oxfmt on the changed files pass.
- [x] Patch changeset for `brumate`.

## Proof

Base 95bf5a44: `pnpm --filter brumate test cookies.test.ts` gave 1 failed, 12 passed. After the fix all pass. See `log.md`.

## Risk

Low. Code that calls `cookies.hasOwnProperty(...)` on the result would now fail; none in the repo.
