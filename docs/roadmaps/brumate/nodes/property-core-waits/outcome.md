# Outcome: property-core-waits

## Built

- `packages/brumate/test/property/support/idle.ts`:
  - `watchCore()`, called after `start`, and `waitForLastCore(limit)`, called before the next page: the wait for the core of the last page. It fails after 10 s by default.
  - `waitForHandlers(limit)`: waits for the core and for the start of the last handler, not for what the handler returns.
- `block-machines/harness.ts`, `scope-lifetimes/pages.ts`, `support/page.ts`, `update-order/support.ts` and `update-order-gaps/code-loads.test.ts` wait for the core of the last page before they open the next one.
- The `settle` functions of the harness and of `lifetimes.test.ts` call `idle()`, and the one of `body.test.ts` calls `waitForHandlers()`. A check that expects no change now runs after the event.
- `promise-prop`, `insert-html`, `search-params`, the `settle` and `clickAndSettle` of `resume-dom` and the streamed body test of `loading` call these helpers in place of waits of 2 to 50 ms.
- `promise-prop.test.ts` has an `it.fails` test for `restart-before-core` (see Gotchas). The harness option `restart` makes it.
- `support/idle.test.ts` imports the runtime before the 200 ms limit. The comment on `idle()` says that only the last of two handlers of one event is waited for.

## Proof

All 13 failures are tests that do not wait long enough, not runtime bugs. There are two causes:

- Old core: a test stopped a page before its core had started, then opened the next page. `vi.resetModules` gives each page a runtime of its own, so the old core started late and took the state records of the next page. Writes there failed with `Cannot read properties of undefined (reading 'b')`.
- Early check: the test checked the page or the runtime before the core had started or before the handler had run.

Each cause was shown by turning one of the two fixes off (temporary switch in `idle.ts`), with delay B.

| File                                | Cause       | Evidence with delay B                                                                    | Change                                         |
| ----------------------------------- | ----------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `block-machines/try`                | old core    | 3 tests fail without `watchCore`: `ok1` stays in place of `caught:Error: bad-2`          | harness                                        |
| `block-machines/for`                | old core    | fails without `watchCore`: `expected '0' to be 'empty'`                                  | harness                                        |
| `block-machines/if`                 | old core    | fails without `watchCore`: the click is lost                                             | harness                                        |
| `block-machines/loading`            | old core    | fails without `watchCore`: `user:v2:0` in place of `fallback`                            | harness                                        |
| `block-machines/offscreen`          | old core    | failed on the base (`none\|1\|\|a`), passes with either fix alone                        | harness                                        |
| `update-order-gaps/memo-errors`     | old core    | failed on the base (`V2:ready` in place of `V2:pending`), passes with either fix alone   | harness                                        |
| `resume-roundtrip/resume-dom`       | old core    | RES-06 fails without `watchCore`: empty markup                                           | harness                                        |
| `signal-model/conformance`          | old core    | ORD-25 fails without `watchCore`. A case with no write opens a page and stops it at once | `support/page.ts`                              |
| `scope-lifetimes/body`              | early check | a case with no step counts 0 scopes in place of 1                                        | `settle` waits for the handlers                |
| `scope-lifetimes/lifetimes`         | early check | 2 tests count 0 scopes in place of 1                                                     | `settle` calls `idle()`                        |
| `scope-lifetimes-gaps/promise-prop` | early check | no click, so the check runs before the core: 0 promise props in place of 1               | `waitForHandlers()`, then `idle()`             |
| `template-markers/insert-html`      | early check | 50 ms for the core: `Cannot read properties of undefined (reading 'listen')`             | `idle()`                                       |
| `stores-navigation/search-params`   | early check | 30 ms after the load: `expected 'p' to be 'a b&c=d'`                                     | `idle()` after the load and after each command |

- base: 3e747d0f, `vitest run test/property --maxWorkers=4`: delay A (100 ms before the import of `client.ts` in `importCore`) fails 12 tests in 9 files. Delay B (100 ms after it) fails tests in all 13 files.
- branch: the same command passes 286 tests, 2 skipped, with delay A and with delay B.
- branch with a 100 ms delay before `options.load` in `runtime/client/code.ts`: only the 3 tests that the brief leaves fail.

Each file still fails with a broken invariant (temporary change in `src`, then restored):

| Change in `src`                                      | Test that fails              |
| ---------------------------------------------------- | ---------------------------- |
| `lists.ts`: a row that leaves stays                  | `for`                        |
| `branches.ts` `branch`: a shown block never switches | `if`                         |
| `updates.ts` `asyncMemo`: an old load is written     | `loading`, `memo-errors`     |
| `branches.ts` `offscreen`: a body is never hidden    | `offscreen`                  |
| `branches.ts` `reset`: does nothing                  | `try`                        |
| `resume.ts` `init`: changes the `title` of each `li` | `resume-dom`, RES-06 strings |
| `updates.ts` `writeSlot`: number writes are dropped  | `resume-dom`, RES-08         |
| `updates.ts`: effect cleanups do not run             | `body`, `lifetimes`          |
| `resume.ts`: a promise prop is not marked plain      | `promise-prop`               |
| `updates.ts` `writeSlot`: an equal value triggers    | `conformance`                |
| `search.ts` `commit`: always pushes                  | `search-params`              |
| `insert.ts`: an insert indexes no markers            | `insert-html`                |

## Deviations

- No changeset: only tests change.

## Stubs left

- None.

## Gotchas

- A harness that calls `vi.resetModules` for each page calls `waitForLastCore()` before it puts the next one in the document, and `watchCore()` after `start`.
- `browser-made`, `children-ready` and `context-repair` still fail with a delay on the code load. The brief leaves them.
- Runtime bug, not one of the 13 failures, pinned for the fix node `restart-before-core`: `start()`, `stop()`, `start()` in one turn loses the state records that stream in later. `stop` disposes the core once it has started (`runtime/boot.ts`, `core?.then(... dispose())`), which is after the second loader's `init`. `pause` (`runtime/client/resume.ts`) then removes the `queue.push` of the new core and ends its loads. On the `promise-prop` page the handler reads nothing and the promise does not settle. Clicks still run.

## Proposed learnings

- A check that expects no change runs after `idle()` or `waitForHandlers()` | before the event runs it passes whatever the runtime does | `packages/brumate/test/property` | no

## Verification

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: pass. The lint warnings are not in changed files.
- Property suite (`vitest run test/property --maxWorkers=4`), as is: 76 files, 287 tests pass, 1 expected failure, 2 skipped.
- With delay A and with delay B, before the review changes: 286 tests pass, 2 skipped. With delay B after them, on the changed files and their folders: 38 files, 112 tests pass, 1 expected failure, 2 skipped.
- With the delay on the code load, before the review changes: 283 pass, and the 3 tests that the brief leaves fail.
- The `restart` test fails with `expected [] to deeply equal [ 'Ada' ]`. It passes with a temporary change in `boot.ts` where `stop` does not dispose once a later `boot` ran.
- Full `brumate` suite after the review changes, in two parts on a loaded machine: 4328 tests pass, 2 expected failures, 2 skipped, and 1 failure in `test/styles/style-files-postcss.test.ts` (a file watcher update that came without the new CSS). That file passes alone, 3 of 3 runs, and this node does not touch it.
- Time of the property suite, one run each with another agent on the machine, before the review changes: base 106.7 s, branch 112.3 s (5% more).

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
