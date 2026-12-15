# Log: invariants-stores-navigation

- 2026-12-16: read the brief, GOAL, the inventory rows (STO-01 to STO-04, NAV-01, NAV-02, RES-10) and the harness code. Nothing existed under `test/property/stores-navigation/`. Reused `block-machines/harness.ts` (`prepare`, `open`, `click`, `pause`) by import. The page helpers of `support/page.ts` were not enough: `open` there passes no request URL, so `search-params.test.ts` renders with its own `resume`.
- STO-01 has no page in it: `Store` and `derived` run without the core, with a fake `Symbol.for('brumate.pass')` that counts the top-level passes. A page would add nothing to the claim.
- STO-02: a reader scope holds the value in its slot, not the store, so the test counts `kept.l.size` (the listeners of the provider store) to show that each open reader listens to the one store and a closed one stops.
- `scope.st` and `scope.v` exist only after the loader loaded the page. The test waits for the scope to exist (`vi.waitFor`) before it reads them.
- Guesses: `track` of `client/guesses.ts` is the entry that counts calls, so the test imports it after `open` (the same module graph as the loader, since `open` calls `vi.resetModules()`) and holds promises that it settles. No fetch, no server function.
- A guess made while no call is out stays until its source changes or the next call ends (decisions.md, module signals). The model follows that. It matches the code.
- A guess made while its source still loads stays when the value streams in, and `resetGuesses` skips it while the source is pending. The model for RES-10 has no other effect before the value arrives.
- Found while running with `FC_RUNS=2000`: the timers of `track` (`setTimeout 0`) of a finished case write into the shared `document` through the old scopes and corrupt the next case. A case now ends its calls and waits a tick before it stops the page. A test bug, not a runtime one.
- Navigation: `navigate` runs in happy-dom with a stubbed `fetch`. The new page is built from the `x-brumate-base` header of the request, as the server does. A chain of layouts `L*` and a last page `P*` stands for the route tree, with the region comments and the scope IDs of the real pages (`base + depth`).
- Stylesheets in the head: happy-dom never ends the `rel=preload` link of `preloadSheets`, so the swap waited 4 s (`WAIT`). The head test ends the preloads with a `MutationObserver` that fires `load`, as a browser does.
- No counterexample found for any claim. No security finding.

## Mutations

Each mutation was a one-line change under `packages/brumate/src`, restored with `git checkout -- <path>`.

| Claim  | Mutation                                                                                                    | Result                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| STO-01 | `store.ts` `flushComputed`: pick the highest `level` first                                                  | `store-send` failed (glitch: a store ran with an old value and then again) and the diamond example failed          |
| STO-01 | `store.ts` `sendStore`: never use the pass of the core                                                      | `store-send` failed (no pass counted)                                                                              |
| STO-01 | `store.ts` `enqueue`: compute at once, not behind the listeners of the source                               | all three tests of `store-send` failed                                                                             |
| STO-02 | `client/context.ts` `storeUpdate`: replace the store in `scope.st` with a new one                           | `provider-store` failed on the first command                                                                       |
| STO-03 | `client/guesses.ts` `track`: reset after any call, not the last one                                         | all three guess tests failed                                                                                       |
| RES-10 | `client/guesses.ts` `sameSource`: drop the settled-promise case                                             | streamed guess test failed (shows `S`, not the guess)                                                              |
| STO-04 | `client/search.ts` `commit`: do not write the other signals of the parameter                                | `search-params` failed on the first `both` command                                                                 |
| STO-04 | `client/search.ts` `editQuery`: keep the repeated pieces of a changed name                                  | failed (`?a=p&a=p`)                                                                                                |
| STO-04 | `client/search.ts` `follow`: write only the first signal that changed                                       | failed                                                                                                             |
| NAV-01 | `navigate.ts` `plan`: keep a layout whatever its key                                                        | both visit tests failed                                                                                            |
| NAV-01 | `navigate.ts` `load`: remove the abort check in `read`, then also the two after `preloadSheets` and `leave` | the first overlap property failed only with all three removed. See the review round below for the single removals. |
| NAV-02 | `navigate.ts` `updateHead`: identify a stylesheet by its markup, not its URL                                | head test failed                                                                                                   |

## Not covered

- STO-01: the store of another library (no `l` set) computes at once, and a derived store with `set` and `update` forms (async). Only the sync form with one value is generated.
- STO-02: "the page state sends only the value". The test only checks that the HTML holds the first value; `stores.test.ts` checks the format.
- STO-04: `server: true` parameters, `history: 'push'`, the `parse` and `serialize` options and the hash.
- NAV-01: a full page swap (another root route, a page that starts its IDs elsewhere, a form post), the stream after the first render, `b-drop`, `b-roots` and `b-alias`, and the view transition.
- NAV-02: scripts (`data-rerun`, module scripts) and `b-bundle` links.

## Review round (2026-12-16)

A fresh review found gaps. Changes:

- Overlap property of `navigate.test.ts`: each visit now has `leaveDelay` (0, 30 or 60 ms), `slowSheet` (a stylesheet that never loads, never on the last visit) and `abortsBody` (the body stream fails with `AbortError` when the request aborts). The log of `start`, `leave` and `enter` shows that the last visit leaves and enters once, and that no visit enters or leaves after a newer one started. Each guard of `load` alone is now caught: after `leave` (`enter` of a stale visit), after `preloadSheets` (`leave` of a stale visit), and the abort check in the `catch` of `read` (`navigate` rejects with `Aborted`). The first review claim that the old test missed them was right: my earlier statement that the guards cover each other held only because the old test reached none of them alone.
- Full swap: a visit with `init` (form post) or `reload` replaces the whole page, reports `leave(false)` and keeps no node. Mutation: `planRoutes` for every visit, caught.
- Guesses: `Model` folds the written value (`n % 2` in the page), so a write can leave the source memo with the value it had. A command `leave` calls `leaveGuesses`; calls of the left page count for nothing. Mutation `track` with `if (false)` instead of the epoch check: caught (module and component tests). Mutation `sameSource` returning false: caught by the streamed test. The recompute-with-the-same-value command does not reach `sameSource` on a page: a memo that computes the same value writes nothing, so the guess memo never runs. Only a streamed promise reaches it.
- The wall-clock wait (`pause(6)`) is gone. `tick` waits for two microtasks and one 0 ms timer, which is what `track` uses, and page checks use `vi.waitFor`.
- `search-params.test.ts`: parameter `t` with `history: 'push'`; commands `wt` and `mixed`. One `pushState` for a handler that changes a pushing parameter, one `replaceState` when only replacing parameters change. Mutation `push = false` caught. The model also changes a name only when its signal changes, so repeated pieces stay as written.
- `store-send.test.ts`: the late listener must hear `late:<value of the send>`, and `added` must be 1 whenever a listener ran.
- Inventory STO-03 reworded.
