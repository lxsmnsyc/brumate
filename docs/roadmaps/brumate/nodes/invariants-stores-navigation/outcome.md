# Outcome: invariants-stores-navigation

## Built

Five test files in `packages/brumate/test/property/stores-navigation/`. No file under `packages/brumate/src` changed. No counterexample: no `it.fails` test and no proposed fix node.

| File                     | Claims         | Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store-send.test.ts`     | STO-01         | Model test. A random DAG of `store` and `derived` stores; commands `send`, `sub`, `unsub`, `read`. The model keeps the source values and recomputes every node. Checks: each listener hears a changed value once, a started derived store runs once per send and never with a mixed state, one top-level pass per send, and no listener outside a pass. A second property: derived stores compute after every listener that the send began with, and a listener added during the send runs in it. |
| `provider-store.test.ts` | STO-02         | Model test on a resumed page (provider with `$toStore(signal)`, three readers, one in an `#if`). Commands: provider write, reader write, toggle. The store of the provider, `scope.st` and the listener count stay as they were.                                                                                                                                                                                                                                                                  |
| `guesses.test.ts`        | STO-03, RES-10 | Model test with three runtime paths: `optimisticStore` of a module, `$optimistic` in a component, and a component whose source streams in (`lateChunks`). Commands: guess, source write, call begin, call end (any order), value arrival.                                                                                                                                                                                                                                                         |
| `search-params.test.ts`  | STO-04         | Model test on a resumed page with two components on one parameter and a second parameter with a default. Initial URL with repeated and foreign pieces, prerendered with and without the query. Commands: writes, a handler that writes two parameters, history moves. Checks the three signals, `location.search` and the number of `replaceState` calls.                                                                                                                                         |
| `navigate.test.ts`       | NAV-01, NAV-02 | Model test of `navigate` in happy-dom with a stubbed `fetch`: chains of layouts and a page, kept layouts keep their nodes, the first replaced depth is replaced with all below it. An overlap property with random response delays and late bodies. A head property for stylesheets (URL), inline styles (`b-style`) and other elements (markup), for a swap of routes and a full swap.                                                                                                           |

Which layer each claim covers:

| Claim  | Model                            | Runtime                                                          | End-to-end page                                                                          |
| ------ | -------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| STO-01 | yes, a model of values and runs  | `store.ts` `derived`, `sendStore`, pass hook                     | no, the core is not loaded; `stores/` tests have pages                                   |
| STO-02 | yes, a model of the value        | `client/context.ts` and `store.ts` on a resumed page             | yes, server render, resume, clicks                                                       |
| STO-03 | yes                              | `guesses.ts` `optimisticStore`, `guess`, `track`, `resetGuesses` | yes, a component page; the calls are held promises of `track`, not real server functions |
| RES-10 | yes                              | `guesses.ts` `sameSource`, `updates.ts` `memo`                   | yes, with a streamed `#loading` chunk                                                    |
| STO-04 | yes, a model of the query string | `client/search.ts`, `search-params.ts`, the loader hook          | yes, server render with a request URL, resume, popstate                                  |
| NAV-01 | yes, a model of the chain        | `navigate.ts` `plan`, `replaceRoutes`, `load`                    | no, a stubbed `fetch` and hand-written pages; no real server                             |
| NAV-02 | yes, a model of the head         | `navigate.ts` `updateHead`                                       | no, same as NAV-01                                                                       |

Inventory: the `covered by` column of RES-10, STO-01 to STO-04, NAV-01 and NAV-02 now names this node, and the counts table too.

## Deviations

- The brief says "one value per send for store readers". The test states it as the listener and run counts of `derived` stores, since a `Store` has no other reader.
- The model of the guess follows decisions.md: a guess made with no call out stays until its source changes or a later call ends. The inventory row says only "the call ends".

## Stubs left

- None. `guesses.test.ts` holds its server calls as promises that it passes to `track`. A test with real server functions and `fetch` exists in `resume.test.ts`.

## Gotchas

- The timers of `track` (`setTimeout 0`) of an old page write the shared `document` through the old scopes. A test case must end its calls and wait a tick before the page stops, or it corrupts the next case. Seen with `FC_RUNS=2000`.
- A loader of an earlier case that a failing case did not stop keeps handling events. `search-params.test.ts` stops it at the start of each case.
- `scope.st`, `scope.v` and `client.scopes` fill after the loader loaded the page. Wait for them.
- In happy-dom a `rel=preload` link never loads, so `preloadSheets` waits `WAIT` (4 s) for each new stylesheet. The head test fires `load` from a `MutationObserver`.
- The guards for a visit that a newer one replaced (`load`: after `preloadSheets`, after `leave`, in `read` and its `catch`) each have a test now: a slow `leave`, a stylesheet that never loads and a body that fails with `AbortError`. Each removed alone fails the overlap property.
- `later()` in `navigate.test.ts` delays the body, not only the response, and can fail the body with `AbortError` as a fetch does.

## Proposed learnings

- A model test of a page must end every timer that the runtime started for the case before it stops the page | the timers write the shared `document` through old scopes | `packages/brumate/test/property/` | no
- Do not mutate one of several redundant guards to prove a test is not vacuous: remove them together | single removals survive | `packages/brumate/test/property/` | no

## Verification

- `pnpm --filter brumate test property/stores-navigation`: 5 files, 12 tests, passed, about 10 s (default 100 runs; page properties capped at 20 to 25, navigation at 100).
- `FC_RUNS=2000 npx vitest run test/property/stores-navigation` (in `packages/brumate`): 12 tests passed, 26 s. Caps under `FC_RUNS`: component guesses 60, streamed guess 40, module guess store 400, provider store 60, search params 50, visits 300 and overlap 200, head and store sends run the full 2000.
- Mutations: 18, each killed, singly. See `log.md`. One extra: a guess `sameSource` is reached only by the streamed test.
- `npx oxlint packages/brumate/test/property/stores-navigation`: clean. `pnpm format:check`: passed. `pnpm --filter brumate typecheck`: passed (after `pnpm --filter brumate build`).

## Size

- Estimated M, actual M. Pages, timers and the overlap race took most of the time.
- Risk estimated low, measured low. The tests pass on the current code; the only cost is run time of the page properties.
