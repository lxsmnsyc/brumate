# Log: fix-call-load-rejection

- 2026-12-16 base dc613c25 (release/0.10.1): added two plain tests to `packages/brumate/test/call-now.test.ts` (a call and a handler whose module fails at once, behind one whose module answers after 8 ms; a `process` `unhandledRejection` listener collects reports). Command: `npx vitest run test/call-now.test.ts` in `packages/brumate`. Result on base: both new tests fail (`expected [ Error: chunk failed ] to deeply equal []`). After the fix: 4 of 4 pass.
- The handler path has the same shape: `loaded` in `handle` had no handler when `TRACE` is off. A failed handler goes to `fail` (nearest `#try`), so its promise resolves; the test checks that and the missing report.
- Size: `pnpm bench --only brumate --scenario todos` gives 14.8 kB gzip JS before `load` on base and on the branch.
