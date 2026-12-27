# Outcome: invariants-scope-lifetimes-await

## Built

- `packages/brumate/test/property/scope-lifetimes/`:
  - `async-pages.ts`: `prepareFiles(name, files)` compiles a page with `.brm` and plain `.ts` files and opens with `open` of `block-machines/harness.ts` (reused by import, with its gate of async memos). Page sources: `bodyFiles`, `lateFiles`, `contextFiles`, `staticFiles`.
  - `body.test.ts`: leaves in rows of a block, each with a `#loading (mine)` memo that loads again, an async effect that waits on a hold, and a `$resolve` wait. Model of loads, runs and waits; one property, one fixed example (two loads in flight), three `it.fails` pins.
  - `late.test.ts`: components that wait at `await $memo(...)` in a block that opens, closes and fills with rows. One property, two `it.fails` pins.
  - `context.test.ts`: providers in a closing `#if`, readers in the children of a provider and in `#for` rows, a reader outside every provider. One property, one `it.fails` pin.
  - `tables.test.ts`: the runtime alone (`memo`, `timed`, `memoSignal`, `resolve`, `destroy` on plain scopes, fake timers). One property.
- Each test file has the invariants and the model rules in its header comment.

| Claim                                                                                            | Model only                              | Runtime, no page                                     | Page end to end                                                         |
| ------------------------------------------------------------------------------------------------ | --------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------- |
| SCP-02 no key of a gone scope in `loads`, `loadingSlots`, `timers`, `memoControllers`, `waiters` |                                         | `tables.test.ts` (all five, exact keys, timer count) | `body.test.ts` (loads, loadingSlots, waiters), `late.test.ts` (waiters) |
| SCP-03 a late load writes nothing                                                                |                                         | `tables.test.ts` (value unchanged)                   | `body.test.ts`, `late.test.ts` (nothing shows)                          |
| Cleanups run once, also for a pending async run (effects.md rules 1 and 3)                       | model of runs in `body.test.ts`         |                                                      | `body.test.ts` (log as multiset, balance at the end)                    |
| `$resolve` rejects with `AbortError` when the scope leaves                                       |                                         | `tables.test.ts`                                     | `body.test.ts`                                                          |
| Body closed while its memo loads, then reopened (fresh scopes, fresh loads)                      | model in `body.test.ts`, `late.test.ts` |                                                      | both                                                                    |
| Await in a component: held body, dropped body, late settle                                       | model in `late.test.ts`                 |                                                      | `late.test.ts`                                                          |
| SCP-12, SCP-06 nearest provider, no value of a closed provider                                   | model in `context.test.ts`              |                                                      | `context.test.ts` (scopes with `v` are the live providers)              |
| TPL-12 indexes hold no connected node of a gone scope                                            |                                         |                                                      | `context.test.ts` (checked after each step)                             |

## Findings

Pinned by `it.fails`. A counterexample is not fixed here.

1. `loading-first-load`, which has the cause of the existing fix node `loading-reopen`: the one-shot wait in `countLoads` (`waits.ts`, near line 695) never follows a newer load. It merges into `loading-reopen`. That fix must drop the `canRun` rule of `bump` in `body.test.ts` and turn pins 1a to 1c (the three `it.fails` of `the first load of a leaf that the browser renders`) into plain `it`. (area `packages/brumate/src/runtime/client/waits.ts`, `countLoads` and the render wait; size S to M, risk low). Input: a leaf that the browser renders (`#loading (mine)` body, memo `$memo(load(n))`), then a newer load of the memo before the first settles. Expected (async-data.md: only the latest run is written, an older answer is dropped): the body follows the latest load. Found, three ways (`body.test.ts`, `the first load of a leaf that the browser renders`):
   - 1a: the first load settles while the latest is pending: the empty body shows, not the fallback;
   - 1b: the latest load settles first: the fallback stays until the first load settles;
   - 1c: the first load rejects after it was replaced: the error reaches `onError`.
2. `scope-static-component-leak` (area `packages/brumate/src/runtime/client/scopes.ts`, `destroyNodes`/`removeBlock`, or the compiler giving the root a marker; size M, risk medium). Input: `#if (outside) { <Reader /> }`, a component with no signal, event or binding, rendered by the browser, opened and closed. Cause: no `b-b` or marker, so `destroyNodes` cannot reach the scope, which is only in `host.owned`. Cheaper fix: pass the scopes in `rendered` (`blocks.ts` near line 43) as `extra` to `destroyNodes`. Expected (SCP-05): only the scope of the page is left. Found: the scope of the component stays in `scopes`, one more for each open. The block has no scope of its own and the markup has no `b-b` or comment marker, so `destroyNodes` cannot find it (`context.test.ts`).
3. `await-callbacks-after-swap` (area `packages/brumate/src/runtime/client/waits.ts` and `scopes.ts`; size S, risk low). Input: a block that the browser opens with two components that wait at `await $memo(...)`, one memo settles. Expected (effects.md: the callback runs after the markup is in the page; async-data.md: callbacks of a new body run after the swap): no `$client` callback yet. Found: `up` for the component whose memo settled, while the body is held and also when the block dropped it (it gets its `down` when the last memo settles) (`late.test.ts`).

No security weakness found.

Not a finding, by the docs: a body held at `await` stays in `scopes` and `waiters` until its last memo settles, since a switch back before then must not load again.

## Deviations

- The brief names `memoControllers`, `loads`, `loadingSlots`, `timers` and `waiters` for pages. Only a server function call takes the memo signal, so `memoControllers` and `timers` are driven in `tables.test.ts` on the runtime without a page; pages check them for keys of gone scopes (empty).
- Page properties run `Math.min(FC_RUNS, 500)` (see Verification).
- The brief's input "a body whose load settles after its scope is gone" is covered for `#loading` leaves and `await` components. The `#loading (memo)` header machine itself stays in `invariants-block-machines`.

## Stubs left

- None.

## Gotchas

- A scope in a runtime test needs `s` with all its slots, or `removeScope` skips its keys.
- `loads` keeps its key after a load settles.
- The first click waits for the handler code, so settle on the page and the log.
- `pnpm exec tsc --noEmit` in `packages/brumate` shows errors outside this folder until `pnpm --filter brumate build` has run (dist missing).
- If finding 3 is fixed, no property changes (the property does not check when `up` runs, only the balance). If finding 1 is fixed, drop the `canRun` rule of `bump` in `body.test.ts` and turn the pins into plain tests.

## Proposed learnings

- A runtime test that calls `memo`, `timed` and `destroy` on plain scopes needs `s` as long as the slots | `removeScope` loops over `s.length` | packages/brumate/test/property | no

## Mutations

All reverted with `git checkout`. Detection by the default run unless noted.

| Mutation                                            | Caught by                                           |
| --------------------------------------------------- | --------------------------------------------------- |
| M1 `removeScope` keeps the `loads` key              | body, tables                                        |
| M2 keeps the `loadingSlots` key                     | body, tables                                        |
| M3 no `abort()` of the memo controller              | tables                                              |
| M4 no `clearTimeout` of the timer                   | tables (first survived; timer count added)          |
| M5 no end of the waits of the scope                 | body, late, tables                                  |
| M6 scope stays in `scopes`                          | body, context, late, tables                         |
| M7 a stale async run does not clean up              | body                                                |
| M8 `asyncMemo` writes a load that is not the latest | body (after narrowing picks), fixed example, tables |
| M9 reader takes the outermost provider              | context                                             |
| M10 wait of a gone scope stays in `waiters`         | late                                                |
| M11 reader falls back to the last provided value    | context                                             |
| M13 `stop` does not mark a pending run gone         | body                                                |
| M14 `destroy` keeps the cleanup it ran              | late                                                |
| M15 an await wait never sees its scope gone         | late                                                |
| M16 `removeScope` keeps the `guesses` key           | tables (guess operation added)                      |

No mutation survived in the end.

## Verification

- `pnpm --filter brumate test property/scope-lifetimes`: 13 passed, 6 expected fail; 17 s.
- `FC_RUNS=2000`: body, late, context and tables together 25.5 s (6 passed, 6 expected fail; page properties capped at 500 runs by `pageRuns`, `tables.test.ts` runs 2000). `lifetimes.test.ts` (not mine) could not run at 2000 in one command: this shell moves a command past 175 s to the background and kills it (exit 144). At `FC_RUNS=1000` it took 172 s and passed (7 passed, no expected fail), so 2000 needs about 340 s. A run of the whole folder at 2000 was not possible for that reason.
- `oxlint` on the folder: 0 errors, 0 warnings. `oxfmt --check packages/brumate/test/property`: pass. `tsc --noEmit` in `packages/brumate`: no error in this folder.
- No file under `packages/*/src` changed.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
