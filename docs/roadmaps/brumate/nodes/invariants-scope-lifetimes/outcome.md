# Outcome: invariants-scope-lifetimes

## Built

- `packages/brumate/test/property/scope-lifetimes/`:
  - `pages.ts`: `prepare(variant)` compiles a host page with two components once (`Host`, `Leaf`, `Box`), `open(prepared, props)` renders it on the server, puts it in happy-dom and resumes it, `serverComponent(prepared)` imports the server module. Variants: `flat`, and `boxed` (the blocks sit in a `Box` that renders them as `children`, so they are inserted into another scope).
  - `model.ts`: `Model`, a plain value of the page (show flag, inner flag, rows, live components with their effect run counts) and `arbitraryScenario()` (start state, variant, 1 to 8 operations: toggle, inner toggle, push, drop first, drop last, reverse, clear, tick of one live component).
  - `lifetimes.test.ts`: four properties.
- Properties (each has its invariant in the test name):
  1. After each step the DOM leaves, the new log entries (`client-up`, `client-down`, `effect-up`, `effect-down`) and the scope tree equal the model. The log check is exact as a multiset, so a cleanup that runs twice, or not at all, or a callback that runs again for a kept row, fails. The tree check: a scope's key is its ID, none is `gone`, `p` and `o` are live and list the scope in `children` and `owned`, every child is live. The number of scopes is a function of the shape (variant, show, inner, row count), whatever the steps were, so a closed block leaves none. Connected nodes in `elements` and `comments` belong to a live scope. Start states cover server-rendered (`startShow` true) and browser-rendered (`startShow` false, then opened) blocks, and rows the browser pushes.
  2. `it.fails`: the cleanups of a closing block run in one order, whoever rendered it (see Findings).
  3. After the last step and a close of the page's block, every up has a down (balance 0 for each component and kind), the page has no leaf, only the host scope is left, and every connected node of the `elements` and `comments` indexes belongs to the host scope.
  4. A second server render with `base` set to the `b-next` of the first names no scope ID that the first named.
- A reopened block makes fresh components: property 1 expects `client-up` again for each, and an `effect-up` without `effect-down` for the first tick of a fresh one.

## Findings

- `scope-cleanup-order` (fix node, in the roadmap: markup order on both paths; area `packages/brumate/src/runtime/client/scopes.ts`, size S, risk low). Two findings:
  1. Neither path runs the cleanups in the order of the markup, which `website/docs/effects.md:319` documents. Input: a host with rows 1 and 2, inner open, closed once. Expected: `box, top, row1, in1, row2, in2` (boxed) or `top, row1, in1, row2, in2` (flat). Found: `in1, row1, in2, row2` for the rows, then `box, top` (browser opened) or `top, box` (server rendered). Flat gives `in1, row1, in2, row2, top` on both paths.
  2. The two paths differ: the box and `top` swap places (input: boxed, no rows, open then close, against server-rendered then close).
  - Cause guess: `destroy` (scopes.ts:60) removes children, then the `owned` set (scopes.ts:71), in creation order. A server-rendered block has no `owned` entries for its components, so the DOM scan of `destroyNodes` (scopes.ts:153) finds them and collects them in a set. The two paths order them differently, and a row scope runs its inner block before its own component.
  - Pinned by `it.fails('runs the cleanups of a closing block in the order of the markup')` (seed 20261209; it asserts the markup order on both paths), and by four plain tests in `the order of the cleanups today` that pin the exact orders above (browser and server, boxed and flat), so a timeout or a render mismatch cannot pass as the finding. When the fix lands, turn the `it.fails` into `it` and update or delete the four pins.
- No other counterexample in 2000 runs per property (see Verification).

## Deviations

- The brief says cleanups run "in reverse order of creation". The runtime and the docs do not say that and do not do it, so the properties check exactly once, and the fresh-component and tree rules, not a global reverse order. See Findings.
- A multi-component page loader lives in this folder (`pages.ts`) because `support/page.ts` `loadPage` loads one component. No change to `support/`.

## Proposed follow-up node

- `invariants-scope-lifetimes-await` (area `packages/brumate/test/property/scope-lifetimes/`, size M, after the fix node above): extend `pages.ts` with a host that has `#loading`/`#await` bodies and `createContext`/`$setContext` providers. Inputs: a body closed while its memo loads, then reopened; a body whose load settles after the scope is gone; a context provider in a closing `#if` with a reader in a `#for` row. Expected: the cleanups run once, the late load writes nothing, `memoControllers`, `loads`, `loadingSlots`, `timers` and `waiters` hold no key of a gone scope, and a reader finds no value of a closed provider. Reason: this node leaves them undriven.

## Stubs left

- None.

## Gotchas

- `settle` in `lifetimes.test.ts` waits on the page and the log with a 3 s deadline and a 4 ms tail for entries that should not be there. On a loaded machine a slow handler load can exceed the deadline and fail a run, and a tail that is too short can miss a late extra entry. A failure that shows a timeout is load, not a finding; rerun once.
- The index maps `elements` and `comments` sweep lazily (`sweepIndexes`, from 4096 entries), so property 1 checks only connected nodes. A leak of disconnected nodes below the threshold is by design and not checked.
- Effects never run at load, so effect cleanups only exist after a tick. The tick operation covers the effect path.
- `$client(..., 'load')` warns "runs before any interaction"; `prepare` filters only that warning.
- `vi.resetModules()` runs in `open`, so import `runtime/client/state.ts` after `open` to read the same `scopes` map the page uses.
- `test/.output/property-scopes` holds the compiled pages; `afterAll` removes them.

## Proposed learnings

- Property tests of the client runtime read `scopes` from `state.ts` after the page opens, and check the log as a sorted multiset | order of independent cleanups is not a rule | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/scope-lifetimes`: 3 passed, 1 expected fail; 9 s on an idle machine, 29 s and 66 s when other worktrees ran tests. The range is load.
- `FC_RUNS=2000`: 3 passed, 1 expected fail; 154 s; no new counterexample.
- `pnpm --filter brumate typecheck` pass; `oxlint` on the folder 0 errors and 0 warnings (the two `no-await-in-loop` sites have a disable comment: steps are sequential); `oxfmt --check packages/brumate/test/property` pass.
- No file under `packages/*/src` changed.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
