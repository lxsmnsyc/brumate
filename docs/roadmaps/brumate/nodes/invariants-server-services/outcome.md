# Outcome: invariants-server-services

## Built

- `packages/brumate/test/property/server-services/batch.test.ts` (SVC-01), `cache.test.ts` (SVC-02) and `rate-limit.test.ts` (SVC-03). Each test has a one-line statement of its invariant.
- The inventory rows SVC-01 to SVC-03 now name this node and their guards.
- No file under `packages/brumate/src` changed.

| Claim                                                                                    | Model                                                                | Real runtime                                       |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| SVC-01 each call gets its own key's value, any order, repeats, limit                     | map from key to value, distinct keys, `ceil(distinct / limit)` reads | `batched` in happy-dom with fake timers            |
| SVC-01 `wait` gathers calls, the next batch opens at the next call                       | batches by first call time plus wait                                 | `batched` with `wait`                              |
| SVC-01 a failed read or a throwing lookup rejects only its calls                         | rejection set by read group and key                                  | `batched`                                          |
| SVC-01 the server reads each call at once                                                | one read per call                                                    | `batched` with `document` undefined                |
| SVC-02 a result is kept until `maxAge` or a revalidated tag                              | map of arguments to run number and end time, dropped by tag          | `cached` with a memory store and mocked `Date.now` |
| SVC-02 calls with the same arguments share one run, others do not                        | one run per distinct argument                                        | `cached` with held promises                        |
| SVC-02 each caller gets its own copy, a failure is not kept                              | copies compared per caller, run count                                | `cached`                                           |
| SVC-03 at most `max` per window and per key, at most `2 * max - 1` in a window-long span | counts of admitted calls                                             | `rateLimit` with `setRateLimitClock`               |
| SVC-03 the count is this window plus the last one weighed                                | the documented formula, in integers                                  | `rateLimit`                                        |
| SVC-03 an edge burst is refused, `Retry-After` is the wait                               | exact wait replay, one second less fails                             | `rateLimit`                                        |
| SVC-03 keys and targets count apart, simultaneous calls admit `min(n, max)`              | answers of key a alone against mixed                                 | `rateLimit` with a store that answers late         |

## Proof

Not a fix node. Two `it.fails` tests pin counterexamples (see Gotchas).

## Deviations

- The brief says "never more than its limit in a window". That holds for each aligned window. For a span of one window that starts at any time, the sliding count allows up to `2 * max - 1` (see Gotchas), so the test asserts that bound for spans and `max` for aligned windows.

## Stubs left

- None.

## Gotchas

- Proposed fix node `cache-revalidate-running` (area: runtime/cache.ts, should). Input: a call of a `cached` function starts and is still running, then `revalidate(tag)` for one of its tags, then a call with the same arguments. Expected: the second call does not get the value of the run that began before the revalidation (the docs say a revalidated result is dropped and the next call runs again). Found: the second call joins the old run and gets its value, since the key of the shared `running` map ignores tag versions. Fix: include the tag versions in the key. Pinned by the `it.fails` test "does not give a call after revalidate the value of a run that began before it" in `cache.test.ts` (seed 20261209, shrunk input `{"arg":0,"extraTags":[]}`). Remove `it.fails` when it lands.
- Proposed fix node `rate-limit-edge-race` (area: runtime/rate-limit.ts, should). Input: `max` 1, window 1000 ms, a store whose `increment` answers late, call 1 at 999 ms and call 2 at 1000 ms, 2 turns apart, call 1 counting 4 turns late. Expected: at most `2 * max - 1` admitted in a span of one window (1 here). Found: both pass, since call 2 reads the last window as empty before call 1 has counted. A late store can overshoot a span by one call, to `2 * max`. Pinned by the `it.fails` test "admits at most 2 * max - 1 in a span of one window, also when the store answers late across a window edge" in `rate-limit.test.ts` (seed 20261209). The no-edge case (exactly `min(n, max)`) is a passing test.
- Proposed fix node `batch-limit-nan` (area: runtime/batch.ts, could). Input: `batched(read, lookup, { limit: NaN })`. Expected: a call resolves, or the option is refused. Found: `Math.max(1, NaN)` is `NaN`, so the flush calls `readMany([])` once and never reads the keys, and every call hangs. Checked in a scratch test, not pinned.
- The default key identity of `batched` is the key itself, or its JSON for an object. The docs promise nothing more, and JSON is lossy (`{ a: undefined }` and `{}` are equal), so the batch test does not generate such keys.
- The "documented count" model in `rate-limit.test.ts` is the formula of the runtime, written with integers. It guards drift only. The independent checks are the bound of `max` per aligned window, the first `max` calls of a clean window, the edge burst and the `Retry-After` replay.
- No other counterexample. One design bound, not a bug: decisions.md and `security.md` name a sliding count of two counters. It allows a burst of `max` at the end of one window followed by `max - 1` calls spread over the next window, which is up to `2 * max - 1` in a span of one window (max 4, window 10 s: 4 calls at 9.99 s, 3 at 19.98 s). The doc only promises that a burst at the edge does not get through, and that holds. The user may want the doc to name the bound.
- Batch tests need `// @vitest-environment happy-dom` and fake timers; `batched` reads each key at once when `document` is undefined.
- A fresh worktree needs `pnpm --filter brumate build` before `tsc --noEmit`.

## Proposed learnings

- A test of a service with time uses `setRateLimitClock` or a mocked `Date.now` and a fresh store per run | state in the module store would leak between cases | packages/brumate/test/property/server-services | no

## Verification

- `pnpm --filter brumate test property/server-services` (default 100 runs): 3 files, 17 passed, 2 expected fails, 3.0 s.
- `FC_RUNS=2000`: 17 passed, 2 expected fails, 3.4 s. The shared-run cache property is capped at 50 runs, the object-key batch property at 30 and the revalidate-while-running property at 20, since each waits on promises.
- Mutations: see log.md. Seven runtime mutations, seven caught (one after strengthening the copy test), all restored.
- `pnpm exec oxlint packages/brumate/test/property/server-services`: clean. `oxfmt` on the folder and `inventory.md`: clean. `pnpm exec tsc --noEmit` in `packages/brumate` after a build: clean.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
