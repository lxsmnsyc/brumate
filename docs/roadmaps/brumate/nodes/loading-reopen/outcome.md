# Outcome: loading-reopen

## Built

- `packages/brumate/src/runtime/client/waits.ts`: `countLoads(id, values, memos)` takes a memo with a slot as its scope and slot (`memos`) and waits for the slot (`followLoading`) until the memo stops loading, as its latest load settles. A render that has not set its slots yet is read a microtask later. A memo that ends with an error goes to `failOnce`, as a rejection did. The rejection of the first load of a render memo counts only while it is the latest load (no `loads` entry for the slot). A value in `values` (a memo with no slot, a thenable) keeps the old wait by value.
- `packages/brumate/src/codegen/client.ts` (`prologue`) and `codegen/markup.ts` (`emitTryNodes`, option `deferred`): in a render function of the update part, each body of a `#try` that the function renders in place declares the memos that it reads at its start, not at the top of the function. Reads outside every `#try` stay at the top. `markup.ts` `countLoadsCall` names memos by scope and slot, so a deferred memo is not named outside its body. A memo that holds an error throws there, so `tryNodes` shows the `#catch` body. The function of the body of a `#try` (`r3`, for `reset`) keeps its reads at the top, as `reset` catches a throw.
- `docs/roadmaps/brumate/contracts/client-pending-boundary.md`: the `countLoads` line says that a memo is followed by its slot.
- Tests: fixtures `loadingReopen`, `loadingReopenNested`, `loadingReopenSame`, `loadingReopenTwo` in `test/render/`, nine tests in `test/resume.test.ts`. `loadingReopenTwo` is in the skip list of `test/differential/data.ts` (the server waits for a load that only the test settles).
- Snapshots: `render/todos`, `search`, `doubler`, `memos` change in the `countLoads` line only.
- Changeset `.changeset/loading-reopen-memo-wait.md` (patch).

## Proof

- base: `472ba400`, `pnpm vitest run test/resume.test.ts -t "opens while its memo loads or holds"` in `packages/brumate`: 6 failed.
- branch: the same command: 6 passed.

## Deviations

- The brief names `waits.ts`, `branches.ts` and `errors.ts`. The error case needed a codegen change (`client.ts`, `markup.ts`): the read of the memo is at the top of the render function, outside the `#try`, so no runtime code could send the error to the `#try`. `branches.ts` and `errors.ts` did not change.
- Pins 1a-1c are not ported (they need the property harness of `feat/invariants`). The three equivalent example tests are in `resume.test.ts`. The orchestrator flips the pins and drops the `canRun` rule of `bump` when `main` merges into `feat/invariants`.
- The reset test follows the input of the invariants outcome (error, then a resolved load, then a load, then reset). A reset while the memo still holds an old error shows the `#catch` again, since the slot holds the error until a load settles.

## Stubs left

- None.

## Gotchas

- A memo that the server computes while the test page renders has a server load too. A test that opens the browser memo must settle the server load and read the stream (`start()` in the new tests), or the slot holds a promise that never settles.
- A render function sets its slots after its body, so `countLoads` of a memo whose slot is not set follows it a microtask later.

## Proposed learnings

- A read of a value that can throw must be inside the `#try` that catches it, also for reads that the compiler hoists | the hoisted read of a render function ran outside the `#try` | packages/brumate/src/codegen | yes

## Verification

- `pnpm --filter brumate test` (in `packages/brumate`): 131 files passed, 3950 tests passed, 1 expected fail.
- `npx oxlint` on the changed files: no new warning (warnings that were there stay). `npx oxfmt --check` on the changed files: pass. `pnpm typecheck` in `packages/brumate`: pass.
- Root `pnpm typecheck`: killed by SIGKILL at `examples/ui` while other workers ran (memory), not a type error. Run again by the orchestrator if needed.
- Size: `pnpm bench --only brumate --scenario todos`, alone, fresh base (origin/release/0.10.1, 26e53547): JS before load 15111 B gzip, dist 34457 B. Branch: 15108 B, dist 34456 B. No increase.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured medium. The codegen move changes where a memo is read in a render function of a `#try` body; the whole suite and its snapshots show no other change.
