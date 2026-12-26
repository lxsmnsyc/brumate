# Outcome: property-timing-flakes

## Built

- `packages/brumate/test/property/support/idle.ts`: `idle(limit)` waits until the client runtime of the open page has no work left. The steps:
  - The loader has started the core, which sets `state.options`.
  - The code loads and `codeReady` have settled.
  - The last handler has started, and what it returned has settled.
  - `updated()` has resolved.
    It repeats while a pass started new work. It fails after `limit` ms (10 s) and names the step that is still pending.
- `support/idle.test.ts`: a core that does not start, a load that does not end, and an async handler.
- `scope-lifetimes/late.test.ts`, `scope-lifetimes/context.test.ts`, `scope-lifetimes-gaps/page-leave.test.ts` and `update-order-gaps/spread.test.ts` call `idle()` in place of their fixed waits of 4 to 50 ms.

## Proof

Cause, the same for the four files: the tests waited a fixed time for work that waits for a code load. A click runs its handler only after the core, the component module and the code of the page have loaded (`runtime/client/handlers.ts`, `handle`). Under load an import takes longer than the wait. It is not a race in the runtime: once a test waits for the load, the page matches the model.

| File                 | Fixed wait                               | What the test saw                                                                                                                                             | Failures on the base |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `late.test.ts`       | 6 ms when the shown text does not change | The click that opens the held block had not run: `waiters: expected +0 to be N`. Also `up and down of 1: expected 1 to be +0`.                                | 36 of 36             |
| `context.test.ts`    | 30 ms in `openClose`                     | The click had not run: `expected [] to deeply equal [ 'bare' ]`. Some runs then reported a missing module, because the folder was removed while the load ran. | 34 of 36             |
| `page-leave.test.ts` | 4 ms when nothing shows at start         | `leavePage` ran before a module had loaded: `the page loaded modules: expected 0 to be greater than 0`.                                                       | 20 of 36             |
| `spread.test.ts`     | 50 ms in the pinned test                 | The first click had not run: `[ '0', 'u', 'u', 'D' ]` in place of `[ 'u', '1', 'u', 'D' ]`.                                                                   | 22 of 36             |

- Deterministic reproduction: add `new Promise((r) => setTimeout(r, 100)).then(() => options.load(id))` in `loadModule` of `runtime/client/code.ts`. On the base, the four failing tests fail on every run with the messages above. On the branch, the tests of the four files pass with the delay.
- A 100 ms delay before `import('./client.ts')` in `importCore` of `runtime/boot.ts` also passes on the branch. The first version of `idle()` did not wait for the start of the core and failed with it.
- base: d0b571dd, 12 copies of one file at once for 3 rounds: late 0/36, context 2/36, page-leave 16/36, spread 14/36 runs pass.
- branch: the same command: 36/36 for each of the four files. `late.test.ts` and `context.test.ts` ran again after the review changes to `idle()`: 36/36 each.

Each changed test still fails with a broken invariant (temporary change in `src`, then restored):

| Change in `src`                                                       | Test that fails                      |
| --------------------------------------------------------------------- | ------------------------------------ |
| `waits.ts` `leave`: a body shows before all its memos settle          | `late.test.ts`, 3 of 3               |
| `scopes.ts`: a destroyed or removed scope runs no cleanup             | `late.test.ts`, the model test       |
| `resume.ts` `leavePage`: no cleanup runs                              | `page-leave.test.ts`, the leave test |
| `scopes.ts` `destroyNodes`: the extra scopes of the block are ignored | `context.test.ts`, 2 of 2            |
| `props.ts`: the spread names of the server are forgotten              | `spread.test.ts`, the pinned test    |

## Deviations

- No changeset: only tests change.

## Stubs left

- None.

## Gotchas

- `idle()` waits for the promise of the last handler only. When two events come before one call, the earlier async handler is not waited for.
- It does not wait for a timer or an animation frame of the page, or for a promise that no handler returns, such as a gated load of a memo.
- A handler that waits for a gate makes `idle()` fail at the deadline.
- Other files under `test/property` still wait a fixed time (`block-machines`, `update-order-gaps`, `compiler-runtime/support.ts` and more). This node did not measure them. `idle()` fits them if they fail under load.

## Proposed learnings

- After a click, a test waits for `idle()` or for its expected state, not for a fixed time | the handler waits for code loads, which take longer on a loaded machine | `packages/brumate/test/property` | no

## Verification

- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- `support/idle.test.ts` and the four files (13 tests): pass as they are, with the code load delay and with the `importCore` delay.
- The five changes in `src` of the table above still fail their tests with the final `idle()`.
- Property suite (`vitest run test/property --maxWorkers=4`): 76 files, 286 tests pass, 2 skipped, 96.2 s. The base took 104.2 s and 98.8 s. One of the two base runs failed, in the `openClose` test of `context.test.ts`.
- Full `brumate` suite with `--maxWorkers=4`, before the review changes to `idle()`: 206 files and 4325 tests pass, 1 expected failure, 2 skipped.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
