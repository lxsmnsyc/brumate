# Log: property-timing-flakes

- Base d0b571dd, 12 copies of one file at once, 3 rounds, `vitest run <file> --maxWorkers=1`: late 0/36, context 2/36, page-leave 16/36, spread 14/36.
- Hypothesis: a test stops waiting before the component code has loaded, so it checks a page that has not handled the click yet.
- Probe: a 100 ms delay before `options.load` in `runtime/client/code.ts` (temporary). All four files fail every run with the messages of the loaded runs.
- Added `test/property/support/idle.ts` and replaced the fixed waits. With the probe in place, 10 of 10 tests pass.
- Under load on the branch: 36/36 for each file.
- Review of 01aa6f9b: `idle()` checked its deadline only between passes, did not wait for an async handler to finish, and did not wait for the start of the core. All three are fixed, with `support/idle.test.ts`.
