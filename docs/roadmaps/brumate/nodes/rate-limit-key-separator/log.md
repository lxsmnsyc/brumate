# Log

## Proof of the bug

- Base commit: a280e879 (release/0.10.1).
- Test: `counts a key and a target apart when they join to the same text` in `packages/brumate/test/rate-limit.test.ts`. Key `"a b"` on route `"c"` counts once, then key `"a"` on route `"b c"` must pass with `max: 1`.
- Command: `pnpm --filter brumate test rate-limit`
- Result on the base: 1 failed, 25 passed. The second call threw `RateLimitError: Too many requests. Try again in 80 seconds`.
- Fix: counter names are `JSON.stringify([key, target, bucket])`. Result after the fix is in outcome.md.
