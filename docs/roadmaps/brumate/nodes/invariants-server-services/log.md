# Log: invariants-server-services

- 2026-12-16: Read the brief, the property-harness, inventory, request-handling and streaming outcomes, `batch.ts`, `cache.ts`, `rate-limit.ts`, `security.md` and decision line 52. No test existed under `test/property/server-services/`. `batch.test.ts`, `cache.test.ts` and `rate-limit.test.ts` hold example tests only.
- Oracles: the doc comment of `batched`, the doc comment of `cached`, `security.md` "Rate limiting" and decisions.md ("two counters per key", "refused requests count too").
- Batch runs under happy-dom with fake timers, since `batched` gathers only when `document` exists. The server path is tested by stubbing `document` to undefined.
- Cache runs against a memory store with `Date.now` mocked. The model keeps a map from argument to run number and end time, and drops by tag.
- Rate limit uses `setRateLimitClock` and one fresh memory store per run.
- Finding, a design bound and not a bug: the sliding count is an approximation. A true window-long span can hold up to `2 * max - 1` admitted calls (for example max 4, window 10 s: 4 calls at 9.99 s and 3 at 19.98 s). The tests assert this bound and the exact bound of one aligned window (`max`). See outcome.md.
- Mutations (each restored with `git checkout -- <path>`):
  - `batch.ts` flush ignores `limit`: 2 tests fail.
  - `batch.ts` timer restarts on each call (debounce): the `wait` model test fails.
  - `cache.ts` freshness ignores tag versions: the scenario test fails.
  - `cache.ts` never shares a running call: the sharing test fails.
  - `cache.ts` returns the shared result without a copy: first survived, since the test only checked the kept result. The copy test now checks each caller's array, and fails.
  - `rate-limit.ts` weights the last window by half: 3 tests fail (documented count, edge burst, retry-after).
  - `rate-limit.ts` drops the key from the counter name: 2 tests fail (documented count, independence).
  - Not mutated: the late-store concurrency test (it matches the existing example test and the atomic `increment`).
- `oxlint` flags `vitest/no-conditional-expect` and `valid-expect` (messages with the seed context), so each file disables them at the top with a reason.
- Review round: added a shared rejecting run test, a revalidate-while-running test (pinned `it.fails`, `cache-revalidate-running`) and a late-store test across a window edge (pinned `it.fails`, `rate-limit-edge-race`; the edge run found it at FC_RUNS=2000). Checked `limit: NaN` in a scratch test (hangs, scratch file removed).
