# Log: property-core-waits

- Base 3e747d0f. Two temporary delays of 100 ms in `runtime/boot.ts` `importCore`: A before `import('./client.ts')`, B after it (the one the review used). `vitest run test/property --maxWorkers=4`: A fails 12 tests in 9 files. B fails all 13 files of the brief.
- A 100 ms delay before `options.load` in `runtime/client/code.ts` fails only `browser-made`, `children-ready` and `context-repair`, which the brief leaves.
- `try`: a probe that stops a page before its core started and opens the next one gives `TypeError: Cannot read properties of undefined (reading 'b')` and a click that does nothing. `vi.resetModules` gives each page a runtime of its own, so the old core takes the state records of the next page.
- The same probe with one runtime instance (`stop()`, then `start()`) works. So the leak needs two copies of the runtime in one document. No `it.fails` test.
- Added `watchCore` to the three harnesses that failing files use, and `idle()` or `waitForHandlers()` to the checks that ran early.
- Review of 5516f583: `start(); stop(); start()` loses streamed records. Reproduced on the `promise-prop` page and pinned with `it.fails` (fix node `restart-before-core`). The earlier probe only clicked, so it did not show this.
