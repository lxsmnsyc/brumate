# Outcome: invariants-update-order-gaps

## Built

Tests only, in `packages/brumate/test/property/update-order-gaps/`. No file under `packages/*/src` changed.

- `calls.test.ts` (ORD-14, BLK-16, no page): drives `call` and `callNow` of `references.ts` with modules that answer after a delay or fail. Invariants: calls and setters that ran start in the order they were made, whatever the order of the loads; each module loads once and only when a call needs it; a call returns the result or the load error; `callNow` runs at once only for a loaded module, never ahead of an earlier call, and at a quiet moment runs exactly when its module has loaded. One `it.fails` pin.
- `code-loads.test.ts` (ORD-14, BLK-16, page): a page with three child components in their own files, each with a button whose handler logs and calls a function prop of the page. Code answers after a random delay for each file. Clicks come in groups. Invariant: handlers start in event order, the function prop calls start in the same order, and each component loads once. A second case puts the button in a `Wrap` that holds server-rendered children written by a `Mid` file, so each handler also waits for its own children.
- `spread.test.ts` (ORD-18): a child gets `{...extra}` and one prop after the spread. Invariant: after each update each prop is the value in the spread, or undefined when the spread no longer has the name, and the prop after the spread keeps its value. One `it.fails` pin.
- `gate.test.ts` (ORD-19): `$gate` with five guards. Invariant: the value changes only when the guard says yes, a reader memo and an effect run once per change and not otherwise, the server renders the first value, a throw is held (the gate and its reader throw when read), and the first value after a held error passes whatever the guard says.
- `memo-errors.test.ts` (ORD-20): a memo chain with a throw, and a memo over an async memo. Invariants: a throw is held and its readers throw it, memos that do not read it run once, a later value clears it; a memo over a loading memo keeps its value, is pending, and takes a new value once, for the latest load only.

Each property has a one-line invariant in its header. `inventory.md` rows ORD-14, 18, 19, 20 and BLK-16 name these files.

## Deviations

- The page test with plain children guards handler order twice in the runtime (`codeReady()` gates every handler, and `lastHandler` chains them), so removing `lastHandler` alone survives it. The second page case (a `Wrap` that holds server-rendered children written by a `Mid` file, so `childrenReady(scope)` differs per handler) catches that mutation. `calls.test.ts` catches each single mutation of `call` and `callNow`.
- The generated spread property starts from an empty server spread, since a counterexample with a server spread is pinned.
- A held error is read through a handler with `try`/`catch`, not through `#try`, to keep the block machine out of this node.
- A memo over a loading memo computes once with the value it already holds when a load starts, and once when the load arrives. This is documented (decisions.md line 28: it keeps its old value and is pending). It is an accepted extra compute and a cheap improvement, not a bug, and has no pin. The property allows it and checks that it never writes a new value.
- `boot.ts` `loadModule` cache: removing it alone survives every test here, because `code.ts` `loadModule` caches too and resume loads each module once. It is a simplification candidate. `code.ts` alone is caught by `calls.test.ts`.
- Page properties are capped at 100 cases (`Math.min(pageRuns(), 100)`) in `gate.test.ts` and `memo-errors.test.ts`, so each runs under 120 s at `FC_RUNS=2000` (93 s and 70 s).

## Stubs left

- None.

## Proposed fix nodes

- id: `fix-spread-props-server-keys`, area: `packages/brumate/src/runtime/client/props.ts` (`spreadProps`, `spreadKeys`), input: a page whose server render spreads `{a: 0}` onto a child, then a click sets the spread to `{b: 1}`, then `{}`. Expected: `a` is undefined in the child after the first click (a key the spread passed before and no longer has becomes undefined). Found: `a` shows 0 for ever, since `spreadKeys` is empty after a resume and only names of browser updates are known. Pin: `spread.test.ts`, `drops a name that the server rendered in the spread` (`it.fails`; seed 20261209 found it from a generated initial spread). Cause guess: the names of the server spread are not in the state of the page. Priority: high, since `{...(open ? rest : {})}` is a documented pattern (components.md:81). After the fix, generate the initial spread in the property (not empty) and turn the pin into a plain property.
- id: `fix-call-load-rejection`, area: `packages/brumate/src/runtime/client/references.ts` (`call`, line 131; the same shape in `handlers.ts` 234). Input: two calls, the code of the first answers after 8 ms, the code of the second fails at once. Expected: no `unhandledrejection` (the call rejects through its promise). Found: `loaded` rejects with no handler until the earlier call has started, so a browser reports `unhandledrejection` and the dev tools show it, then `rejectionhandled`. Pin: `calls.test.ts`, `reports no unhandled rejection for a call whose code fails to load` (`it.fails`). Fix: attach a no-op `catch` to `loaded` where it is made. Priority: low to medium (the dev dock shows it through devtools.ts:915). Fix: `loaded.catch(() => {})` where `loaded` is made.
- No existing fix node has either cause (checked `nodes/` on main: `fix-settle-reentrancy`, `loading-reopen`, `held-error-reset-resume` are other causes).

## Gotchas

- Page properties run `min(FC_RUNS / 8, 500)` cases. A failing page property shrinks for minutes (each case compiles a page) and can hit its 300 s timeout, then print `Cannot find module` for removed pages. Read the first `Shrunk case` line.
- `calls.test.ts` prints Node `PromiseRejectionHandledWarning` lines: they are the counterexample 2 behaviour.
- `memo-errors.test.ts` clears `globalThis.labelRuns` before `open`, since cases of one test share the global.

## Proposed learnings

- A guarded path with two guards needs a mutation of both to show a test is not vacuous | one guard hides the removal of the other | packages/brumate/test/property | no
- A test of event order needs handlers whose waits differ: give a component server-rendered children that another file wrote, so `childrenReady(scope)` differs per handler | with equal waits, removing `lastHandler` goes unseen | packages/brumate/test/property | no

## Claims and where they are checked

| Claim                                                                    | Model | Runtime without a page       | End-to-end page                        |
| ------------------------------------------------------------------------ | ----- | ---------------------------- | -------------------------------------- |
| Calls start in call order, code loads once (ORD-14)                      | no    | `calls.test.ts`              | `code-loads.test.ts` (weak, see above) |
| Handlers start in event order, code loads once (BLK-16)                  | no    | `calls.test.ts` (calls only) | `code-loads.test.ts`                   |
| Spread update unsets dropped names, names after the spread win (ORD-18)  | no    | not here                     | `spread.test.ts` (one `it.fails`)      |
| `$gate` guard, first value, value after a held error (ORD-19)            | no    | not here                     | `gate.test.ts`                         |
| Memo holds a throw, readers throw, a loading read stays pending (ORD-20) | no    | not here                     | `memo-errors.test.ts`                  |

## Mutations

All applied to `src/runtime` and reverted with `git checkout`. Caught: `call` without the `lastCall` chain; `callNow` without `waiting === 0`; `code.ts` cache removed (by `calls.test.ts`); `boot.ts` and `code.ts` caches both removed (`code-loads.test.ts`); `handlers.ts` without `lastHandler` (the `Wrap` case of `code-loads.test.ts`; the plain case misses it); `handlers.ts` without `codeReady()` and without `lastHandler`; `spreadProps` that never unsets and that does not skip names after the spread; `gate` without the pass after a held error and with the guard ignored; `hold` that writes no error; `asyncMemo` that does not check the latest load. Survives: the `boot.ts` cache alone (simplification candidate).

## Verification

- `pnpm --filter brumate test property/update-order-gaps`: 5 files, 8 passed and 2 expected fail, about 11 s.
- `FC_RUNS=2000`, one file at a time in the foreground: gate 93 s, memo-errors 70 s (cap 100 cases); calls 43 s, spread 52 s, code-loads 18 s before the second case (spread and code-loads keep a cap of 500).
- `oxlint`, `format:check` and `tsc --noEmit` pass.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
