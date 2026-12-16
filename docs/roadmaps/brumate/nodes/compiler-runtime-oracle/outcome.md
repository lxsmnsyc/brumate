# Outcome: compiler-runtime-oracle

## Built

- `packages/brumate/test/property/compiler-runtime/`: `support.ts` and five property files, one for each row CMP-12 to CMP-16 of the inventory. Each compiles a generated page and compares three views with a model of the source: server HTML, the page resumed by the loader, and the browser render, at the start and after each command.
- `stale-reads.test.ts` (CMP-12): spreads, computed attributes and conditions that never change are read again when a sibling changes.
- `promises.test.ts` (CMP-13): a value that can be a promise is written when it settles and the latest wins; a value that cannot is written at once.
- `early-memos.test.ts` (CMP-14): a memo that is computed early never throws where the render would not.
- `held-errors.test.ts` (CMP-15): the error that a `#catch` shows is the first error of the markup, with the reads inside the `#try` and with the reads in a child that a parent `#try` catches.
- `load-starts.test.ts` (CMP-16): `await $memo(load(...))` loads start with the values that the statements before them give, and the browser starts each load once.
- The `covered by` column of CMP-12 to CMP-16 in `nodes/invariants-inventory/inventory.md` names this node and the file.
- No file under `packages/brumate/src` changed.

## Proof

Not a fix node. The proof that a property is not vacuous is a mutation of the compiler for each row, in `log.md`.

## Where each claim reaches

| Claim              | Compiler (code of the stage) | Runtime (page behavior)          | End to end (compiled page, three views) |
| ------------------ | ---------------------------- | -------------------------------- | --------------------------------------- |
| CMP-12 stale reads | not matched by text          | covered by `stale-reads.test.ts` | covered, 1 case passes, 3 pinned        |
| CMP-13 promises    | not matched by text          | covered by `promises.test.ts`    | covered, passes                         |
| CMP-14 early memos | not matched by text          | covered by `early-memos.test.ts` | covered, passes                         |
| CMP-15 held errors | not matched by text          | covered by `held-errors.test.ts` | covered, 2 cases pass, 1 pinned         |
| CMP-16 load starts | not matched by text          | covered by `load-starts.test.ts` | covered, 1 case passes, 3 pinned        |

The properties run the compiled page, so each reaches the compiler and the runtime through the page. None of them matches code text.

## Counterexamples and proposed fix nodes

Each is pinned by an `it.fails` test with seed 20261209 and the shrunk input in a comment. The code of `packages/brumate/src` is the same as on `main` for these paths (`git diff origin/feat/invariants main` touches only `swap` in `waits.ts` and `scopes.ts`, `lists.ts`, `inserts.ts`).

| Fix node                           | Area                                                                                | Input                                                                                                                                   | Expected                                                                                       | Found                                                                                                                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fix-attr-spread-update-order`     | `codegen/client.ts` attribute and spread updates (~1382-1431)                       | `<div title=(a>0?'x':'x') {...rest} class="x">`, `rest.title='z'`, click `a++`                                                          | `title="z"` (a later attribute wins, `components.md`)                                          | `title="x"`                                                                                                                                                                                                          |
| `fix-attr-spread-update-order`     | same                                                                                | `<div class=(a>0?'x':'x') {...(a>0?{class:'y'}:{})}>`, click `a++`                                                                      | `class="x y"`                                                                                  | `class="y"` (the update of the spread writes `class` without the attribute); also for a computed class of a constant                                                                                                 |
| `held-error-reset-resume`          | `runtime/client` memo state on resume                                               | `#try { <p>{m0}</p> } #catch (error, reset) {...}`, `m0 = $memo(fail(a > 0))`, the server caught the error (start `a=1`), click `reset` | the `#catch` body again                                                                        | an empty `<p class="r0"></p>`: the resumed page holds no value or error for the memo and does not compute it                                                                                                         |
| `fix-await-memo-wait-slot`         | `codegen/markup.ts` ~1604-1606 and ~1500, `runtime/client/waits.ts` ~428-430        | `const u0 = await $memo(load(q0 + 1)); const u1 = await $memo(load(q0 + 0));`, browser render                                           | `u0` shows `v1`, `u1` shows `v0`                                                               | both show `v1`. Both waits use slot 0 (`$$b.wait($$s1, [...], 0, ...)`), and `wait` takes the value that an earlier wait stored in `scope.s[0]` (proved in review: every memo with no slot gets `at = slots.length`) |
| `fix-await-split-hoisted-function` | `codegen/markup.ts` split at `await`                                                | `function set0(v){ q0 = v }`, `const u0 = await $memo(load(q1))`, `let q0 = $signal(0)`, `set0(0)`                                      | the page, as on the server                                                                     | the browser render shows nothing: the script splits at the `await`, `q0` is declared in the continuation and `set0` does not see it (ReferenceError)                                                                 |
| `fix-await-memo-read-in-memo`      | render codegen: reads of memos inside memo bodies are not rewritten (not the split) | `$memo(await load(Number(u0.name.slice(1))))` where `u0 = $memo(await load(...))`, browser render                                       | `u1` gets the value of `u0` (`async-data.md`: a memo that reads a loading memo gets its value) | the code runs with the memo handle: `u0.name` is undefined (TypeError). The form `await $memo(...)` is not affected                                                                                                  |

The first two rows came from the first worker and were rechecked. The last three are from `load-starts.test.ts`.

## Deviations

- `held-errors.test.ts` does not require the first call that threw to be the first error of the markup. A render runs the memos in the order of their declaration, on the server and in the browser. The shown error is the first one of the markup, and that is what the test checks. Whether the call order should follow the markup is the open question of eager and lazy memos.
- `load-starts.test.ts` compares the browser view only for pages with at most one load, until `fix-await-memo-wait-slot` lands. The arguments of the loads that the browser started are checked for all pages. The property has no load that reads an earlier load (`dep`) in the main run: the pinned case covers it.
- Page properties are capped at 500 cases for `FC_RUNS=2000`.

## Stubs left

- None.

## Gotchas

- `$memo(load(x))` is no awaited memo. The awaited form is `await $memo(load(x))`. The compiler path of `starts.ts` runs for the second form only, so a test with the first form passes whatever `starts.ts` does.
- A `#try` body is its own scope. `heldMemos` settles a memo only for reads in the scope of the memo, so the properties of CMP-15 need a child component for the settled path.
- A write of a signal at the top level of a script is BRM118. A generated page writes through functions.
- `settled` in `support.ts` waits 3 s when the expected text never matches. A check that compares masked text must wait on the masked view, or a run takes minutes.

## Proposed learnings

- A property over generated pages needs a mutation for each row | a form that the compiler does not treat as the feature (here `$memo(load())` against `await $memo(load())`) passes whatever the compiler does | `packages/brumate/test/property` | no

## Verification

- `pnpm exec vitest run test/property/compiler-runtime` in `packages/brumate`: 5 files passed, 6 tests passed, 7 expected failures (the pins), 19 s.
- Each file alone at `FC_RUNS=2000`: all pass (times in `log.md`).
- `pnpm exec oxlint packages/brumate/test/property/compiler-runtime`: clean.
- `pnpm exec tsc --noEmit` in `packages/brumate`: clean.
- `oxfmt` on the folder and on `inventory.md`.

## Size

- Estimated M, actual L. The first worker's pages needed rework: wrong form of the awaited memo, a wait that took minutes, and a property that did not reach the settled path.
- Risk estimated low, measured low. Only tests and docs changed.

## Review notes (2026-12-16)

- `fix-attr-spread-update-order`: one ordered merge for every update, including value attributes. `plan.ts` already reads the spreads of an element when a sibling changes.
- `held-error-reset-resume`: cause not found; `stateValue` and `heldError` (`server.ts` ~1877-1907) send a `MemoError`. The fix node starts with a root-cause step.
- Surviving mutation CMP-14 (`isSafe` with members, `codegen/scopes.ts` ~520): redundant, since `cannotThrow` (`primitive.ts` ~54) rejects member expressions. The `members` parameter is dead code; a simplify candidate.
- Surviving mutation CMP-15 (last instead of first always-read, `patch.ts` ~451): output-equivalent; it only changes the call order of memos, which is the open eager vs lazy question. If an order is decided, assert the `heldLog` order.
- `load-starts.test.ts` skips the browser view for pages with two or more loads until `fix-await-memo-wait-slot` lands; that fix removes the skip.
