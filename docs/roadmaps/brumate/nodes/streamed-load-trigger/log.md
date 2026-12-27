# Log: streamed-load-trigger

- Base 5f8dea85, Chrome 159, production build streamed over `node:http`: each `load` callback of a streamed body throws `TypeError: Cannot read properties of undefined (reading 'gone')` and does not run, 3 of 3 runs. After a navigation the `load`, `idle` and `visible` callbacks of the bodies fail too.
- `origin/main` (0.10.1): same, 3 of 3 runs for both, the error reads `'id'`.
- happy-dom tests miss it because they run the scripts of a chunk in one task.
- Rejected: record before swap. The record reads printed HTML from the page (`READ_PRINTED`), `indexMarkers` needs the markup, `$bQ` is set by the swap, and a fallback would be cleaned up while still in the page. It also leaves portals and a navigation broken.
- Chosen: the core tries the handler again (`setTimeout`) while the scope is missing and records can still come. A first form with a `brumate:records` event cost about twice the bytes.
- `test/streamed-load.test.ts`: 8 of 8 fail on base, 8 of 8 pass on the branch.
- After review: the timer retry became a list of waiting handlers, with a `streams` build feature. Restart tests found a `load` callback that ran twice after a restart before the core loaded.
