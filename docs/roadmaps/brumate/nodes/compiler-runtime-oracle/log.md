# Log: compiler-runtime-oracle

## Method

- One generated component, `Inner.brm`, is rendered twice in one host page: by the server, which the loader resumes (`.srv`), and by the browser from scratch after a click (`.cli`). `support.ts` holds the host and the three views (server HTML, resumed page, browser render). It reuses `block-machines/harness.ts` and `template-markers/dom.ts` by import.
- Each file has a small model of the source and compares the model with the views at the start and after each command.
- Page properties run `Math.min(FC_RUNS, 500)` cases.

## Second worker

- Committed the work of the first worker as a WIP commit, then ran each file alone.
- `held-errors.test.ts` took 140 s for 30 runs: `settled` waited the 3 s limit at each step where the resumed page shows the masked server text. Fixed by waiting on the masked view.
- `held-errors.test.ts` log check: a render runs the memos in the order of their declaration, on the server too (`$$b.ready` at the declaration, errors dropped). The first call that threw is not the first error of the markup, so the check is that the shown error was thrown, not that it was first. The shown error is still the first one of the markup.
- `held-errors.test.ts` second property: the first property puts all reads inside the `#try`, so `heldMemos` never settles a memo (the read is in a body scope). The `inOrder` mutation of `patch.ts` survived. Added a property with the reads in a component `Body.brm` that a parent `#try` catches, which reaches the settled path.
- `load-starts.test.ts` first wrote `$memo(load(...))`, which is no awaited memo, so `findLoadStarts` was never called and the mutations survived. The awaited form is `await $memo(load(...))`. A write of a signal at the top level is BRM118, so a `write` statement is a call of a small function.
- `load-starts.test.ts` found three compiler bugs (see `outcome.md`). The property skips the browser view for pages with two loads or more, and still checks the arguments that the browser started.

## Mutations

Each mutation was a temporary edit of `packages/brumate/src`, restored with `git checkout -- <path>`.

| Row    | Mutation                                                                | Result                                                                                                     |
| ------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| CMP-12 | `plan.ts`: no reads of a live block (`if (false && site.block && ...)`) | killed by `stale-reads.test.ts`                                                                            |
| CMP-12 | `plan.ts`: no reads of the spreads of an element that updates           | killed by `stale-reads.test.ts`                                                                            |
| CMP-13 | `scopes.ts` `mayBePromise`: a call is never a promise                   | killed by `promises.test.ts`                                                                               |
| CMP-14 | `scopes.ts` `isPlainMemo`: drop `isSafe` and `cannotThrow`              | killed by `early-memos.test.ts`                                                                            |
| CMP-14 | `scopes.ts` `isSafe`: members allowed                                   | survived: `cannotThrow` also refuses a member read, so `isSafe` alone is redundant for these shapes        |
| CMP-15 | `patch.ts`: `inOrder` always true                                       | survived the first property (reads inside the `#try` are never settled), killed by the `Body` property     |
| CMP-15 | `patch.ts`: take the last always read instead of the first              | survived: the position only feeds `inOrder`, and no generated shape has two reads that differ in `inOrder` |
| CMP-16 | `starts.ts`: a statement that touches a name does not hold the load     | killed by `load-starts.test.ts`                                                                            |
| CMP-16 | `starts.ts`: a statement that declares a name does not hold the load    | killed by `load-starts.test.ts`                                                                            |

The first `load-starts.test.ts` survived both CMP-16 mutations until the memos were written as `await $memo(...)`.

## Timings

Default (100 runs) and `FC_RUNS=2000` (page properties capped at 500 cases), one file at a time:

| File        | Default | FC_RUNS=2000 |
| ----------- | ------- | ------------ |
| stale-reads | 15.5 s  | 40.0 s       |
| promises    | 10.0 s  | 51.8 s       |
| early-memos | 7.0 s   | 34.4 s       |
| held-errors | 15.0 s  | 62.7 s       |
| load-starts | 18.1 s  | 26.9 s       |

The whole folder takes 19 s at the default (files run in parallel).
