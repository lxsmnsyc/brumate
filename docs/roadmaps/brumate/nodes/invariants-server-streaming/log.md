# Log: invariants-server-streaming

## 2026-12-16

- Found untracked work of a stopped run in `packages/brumate/test/property/server-streaming/`: `pages.ts`, `defer-pages.ts`, `dom.ts`, `streaming.test.ts`. It passed. Kept it and added what was missing.
- Added `escape.test.ts`: `escape`, `escapeAttribute` and `mergeAttributes` (the 2026-12-14 addition).
- happy-dom does not do two things that a browser does when it parses: it keeps `\r` and `\u0000` as they are. No escaping can prevent the browser behavior, so the parser-read-back oracle in `escape.test.ts` is the identity. A lone surrogate survives in happy-dom.
- Oracle for `mergeAttributes`: decisions.md line 131 (a later value wins, all `class` values apply). A `style` is not merged: the later one wins, and the variables of the component come before it.
- Two bugs of the test itself, found with `FC_RUNS=2000`:
  - The swap functions keep `$bN`, `$bQ` and `$bW` on the global object. `applyStream` now resets them, so a run does not see the state of the run before it.
  - The check of the STR-05 test read the document, where a `<template b-c>` is not yet put in place of its body (the browser loader does it). It reads a view of the normalized markup now. The in-order render also replaced the document before the queries; it now runs after them.
- STR-13 test: the stream always showed `ended` because `reader.cancel()` makes the next `read()` return `done`. Fixed with a `left` flag. Before the fix the test did not notice a mutation of `cancel`.
- Pinned two `it.fails` (see outcome.md): a failed `#loading` body inside a `#try` shows its fallback in the in-order page (STR-10), and a memo starts after the reader left (STR-13, inventory row stronger than decisions.md line 50).
- Not run in CI by me: GitHub Actions are not used for this node.

## Mutations (each restored with `git checkout -- <path>`)

| mutation                                                                                  | test that failed                                                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `html.ts` `escape`: `<` left out of the regex                                             | `escape` no `<`, and the read-back, shrunk to `"<"`                    |
| `html.ts` `escapeAttribute`: `"` left out                                                 | `escapeAttribute` no `"`, and the read-back, shrunk to `"\""`          |
| `html.ts` `mergeAttributes`: `class` of both sides no longer joined                       | later value wins and classes apply, shrunk to `[{class:""},{class:0}]` |
| `server.ts` `read`: the `'pending'` branch never taken (a memo that loads computes again) | STR-03 and STR-04                                                      |
| `server.ts` `read`: the `'done'` branch never taken                                       | hangs: the page never settles (the test run did not end; stopped)      |
| `server.ts` `Context.enter`: the first scope number of a boundary body is random          | STR-01/02/10 and STR-05                                                |
| `server.ts` `deferTarget`: `at` has a suffix                                              | STR-09, STR-11                                                         |
| `server.ts` `cancel`: no `event.abort(reason)`                                            | STR-13                                                                 |
| `server.ts` `firstRender`: the tail goes after `</html>`                                  | STR-08                                                                 |
| `server.ts` `failScript`: `b-fail=` renamed                                               | STR-05, STR-06, STR-14                                                 |
| `server.ts` `madeAfter`: `>=` to `>` for the boundary                                     | not caught (STR-06 is covered in part; see outcome.md)                 |

## Runs

- Default `numRuns` (100): `pnpm --filter brumate test property/server-streaming`, 13 passed and 2 expected fails, 1.7 s.
- `FC_RUNS=2000`: 13 passed and 2 expected fails, 20 to 27 s. The streaming properties run 2000 pages each; none was capped.

## Review round (2026-12-16)

- Model: pages are now checked against `expectPage` and `modelIds`, built from the spec alone, for the streamed pages and the page in order. The `nestedCatch ||` escape is gone from the assertions; counterexample 1 is a filter on the in-order property plus an `it.fails` that fails against the model.
- `b-catch` count is exact. First try (one per `#try`) failed at 2000 runs: two failed bodies in one `#try` send two records. The model counts failed bodies that a `#try` holds.
- STR-06: the first oracle (the page with the catch markup in place of the body) failed, since the body keeps its boundary number, which is what decisions.md asks for (the markup after a block keeps its IDs). The oracle is now the page where the body does not throw, without the scopes inside its `#try`. That oracle found counterexample 2 (nested throw, streamed page).
- `mergeAttributes`: values `undefined`, `null`, `false`, names `onClick`, `aria-label`, `b-on`, `b-b`, style as an object. Separate unescape tables for text and attributes.
- STR-13: the `it.fails` is a passing example.
- Runs: default 2.4 s; `FC_RUNS=2000` 45 s.
