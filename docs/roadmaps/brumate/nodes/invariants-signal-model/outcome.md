# Outcome: invariants-signal-model

## Built

- `packages/brumate/test/property/signal-model/`:
  - `model.ts`: the model (graph, `runPass`, `evaluate`), the enumerator of graphs and writes, and `printGraph`, which prints a graph as a `.brm` page (states `$signal`, memos `$memo(track(...))`, effects `$effect`, one handler that applies the writes of `globalThis.modelWrites`).
  - `invariants.ts`: `checkPass`, the rules of one pass checked against a fresh evaluation. These checks are on the model.
  - `model.test.ts`: the exhaustive check on the model: 2035 graphs of 1 to 5 nodes, 2 starts, every list of up to 4 writes, 8 446 406 passes, about 11 s.
  - `compiler.test.ts`: all 2035 graphs are compiled (no DOM, about 2 s). For each slot, `g` lists exactly its direct readers (memos and effects), and a memo has a rank above the rank of every memo it reads.
  - `drive.ts`, `runtime.test.ts`: the real runtime without a page. A module with the table `g` and update functions that call `memo`, `effect` and `get`, and a scope made by hand, driven with `set` inside `pass` from `updates.ts`. For all 2035 graphs, 2 starts and every list of up to 2 writes (156 758 passes): values, memo runs (order and inputs) and the set of effect runs equal the model. The same for every order of every list of 2 or 3 writes to different states (199 872 lists, MOD-04). About 17 s.
  - `conformance.test.ts`: end to end through a compiled page in happy-dom. Seven named shapes (ORD-05 diamond, chain, fan-in and others) with a script of passes, and two properties over generated graphs (MOD-05, and ORD-25 with the writes as one pass or as separate passes, comparing the markup that each of the two pages shows). Capped at 40 cases since each compiles a page.
  - `model.md`: the rules in TLA+ notation, the bound, what covers the model and what covers the runtime, and what the bound does not cover.
- Which claim covers what (also in `model.md`):
  - Model only: MOD-01 to MOD-04, MOD-06 and ORD-25 for every list of up to 4 writes (`model.test.ts`).
  - Compiler: the readers and ranks in `g` for every graph (`compiler.test.ts`).
  - Runtime, no page: MOD-05 for lists of up to 2 writes and MOD-04 for 2 or 3 writes (`runtime.test.ts`). Lists of 3 and 4 writes on the runtime run only in the generated page cases.
  - Runtime, end to end: 7 shapes and up to 40 generated cases per property (`conformance.test.ts`).
- `packages/brumate/test/property/support/source.ts` now prints derived values as `$memo(...)` and imports `$memo` when a spec has memos. Before, they were plain `const x = a + b` and never changed in the browser. This widens the scope of the node into a test-only harness file, at the request of the reviewer. `property/support` and `property/resume-roundtrip` pass with it (25 passed, 4 expected fail, as before; RES-06 and RES-07 now run with live memos).
- Rows covered, `covered by` updated in `invariants-inventory/inventory.md`: ORD-05 (with `invariants-update-order`), ORD-25 (same final state; its source is now `updates.ts` `pass` and `settle`, and reads inside a pass are ORD-02), MOD-01 to MOD-06.
- No file under `packages/brumate/src` changed.

## Counterexamples and proposed fix nodes

None. The runtime matches the model on every rule and on every graph that ran.

## Deviations

- The runtime tests compare the memo runs exactly (order and inputs) and the effects of a pass as a set. Inventory row ORD-07 states the order that the code has today (in the order first scheduled, deepest scope first). No decision fixes it, so the order of effects is an open decision. Until it is made, effects are compared as a set.
- The exhaustive bound of 4 writes holds on the model. On the runtime without a page it is 2 writes (3 for the permutation check), to keep the folder under 60 s (a pass costs about 16 microseconds). End to end it is a sample of 40 graphs.
- ORD-25 second half (reads inside a pass see the writes so far) is ORD-02, left to `invariants-update-order`. The inventory row named `runtime/batch.ts` (server read batching) and now names `updates.ts`.
- MOD-03 (termination) is checked as a bound on the number of runs and the shape of the graphs, with the argument in `model.md`. A pass with a write in an effect is out of the model (BRM187).
- Scope widening: `property/support/source.ts` (see Built).

## Stubs left

- None.

## Gotchas

- An `$effect` that reads only a `$memo` compiles with no warning. One that reads only a plain `const` warns "never runs".
- The names of updates are `m<n>`, `e<n>`, `u<n>` with one counter for the file. The number in the name of a memo is its rank, and it follows the order of declaration. `compiler.test.ts` reads the names with regular expressions on the output, so a change of the output format needs a change there.
- The drive in `drive.ts` builds `g` by hand. It checks `updates.ts` for a correct table, not the table of the compiler; `compiler.test.ts` checks that.
- Effects of one pass run in the order in which writes queued them (a write of `s1` ran `e2` before `e0`), not in the order of declaration.
- A page needs `function onClick()` with the `{onClick}` shorthand; the writes come from a global set by the test, so one click is one pass.
- A failing page property shrinks for about 25 s (each shrink compiles a page).
- `pnpm install --frozen-lockfile` and `pnpm --filter brumate build` are needed in a new worktree before the tests and the typecheck run.

## Proposed learnings

- Drive the runtime with a table written by hand and compare with a model of 20 lines, before building pages | it runs thousands of cases a second, and a page costs 0.15 s | packages/brumate/test/property | no
- Compare the order of effects only as a set until a decision fixes it | no document fixes it, and a test that fixes it blocks a change of the queue | packages/brumate/test/property/signal-model | no

## Verification

- `pnpm --filter brumate test property/signal-model`: 4 files, 16 passed, about 18 s (default runs, seed 20261209).
- `FC_RUNS=2000 pnpm --filter brumate test property/signal-model`: 16 passed, about 18 s. The exhaustive checks do not depend on `FC_RUNS`; the page properties are capped at 40.
- `pnpm --filter brumate test property/support property/resume-roundtrip`: 10 files, 25 passed, 4 expected fail, about 39 s, after the `$memo` change.
- Mutations: eight, in `log.md`; each failed the named tests. The source was restored with `git checkout -- <path>`.
- `pnpm exec oxlint packages/brumate/test/property/signal-model`: 0 errors, 0 warnings. `pnpm exec oxfmt` on the folder and `inventory.md`. `pnpm format:check` pass. `pnpm --filter brumate typecheck` after `pnpm --filter brumate build`: pass.

## Size

- Estimated M, actual M. The model and the enumerator were quick; the first page tests hit the plain `const` of the harness and the order of effects, and the review added the compiler and runtime checks.
- Risk estimated low, measured low. The tests pass on the current code and change no source.
