# Log: invariants-signal-model

## 2026-12-16

- Started from `origin/feat/invariants` (00d0f94b). Nothing of the node existed. `pnpm install --frozen-lockfile` was needed in the worktree.
- Read the briefs, the outcomes of `property-harness` and `invariants-resume-roundtrip`, `contracts/update-pass.md`, "Ordered updates" in `docs/proposals.md`, `docs/decisions.md` (effects run once each after memos), and `updates.ts` (`pass`, `queue`, `drain`, `flushEffects`, `memo`, `writeSlot`).
- Oracle choice: the rules come from the docs. The model is the pass of the proposal: writes land, memos in declaration order if a read changed, effects after. The checks compare with a fresh evaluation of the settled states, not with the code of `runPass`.
- Finding on the harness, not a counterexample: the derived values of `property/support/source.ts` are plain `const x = a + b`. They are not `$memo`, so they never change on the client (a probe page showed the text `1 1` after a write that should give `1 2`). The model pages use `$memo(...)`. A plain `const` read in an `$effect` with no state read gives the warning "reads no value that changes on the client", which is right for a plain const.
- A first run of the page test compared effects in declaration order and found `e2` before `e0, e1` after a write of `s1`. The runtime runs effects in the order that writes queued them: `e2` reads `s1`, and `e0`, `e1` read the memo that `s1` changes. No document fixes the order of effects, so the test compares the effects of a pass as a set and the memos exactly. Not a counterexample.
- Pass timings: `model.test.ts` 8 446 406 passes in about 11 s. `conformance.test.ts` about 6 s for seven shapes plus two page properties of 40 cases (cap), about 17 s for the folder, default runs and `FC_RUNS=2000` alike.
- A page property case takes about 0.15 s (compile, render, resume, 1 to 3 clicks). The cap is 40 cases to keep the folder under 60 s.

## Mutations

Each mutation was made in `packages/brumate/src/runtime/client/updates.ts`, run with `pnpm --filter brumate test property/signal-model/conformance`, and restored with `git checkout -- packages/brumate/src/runtime/client/updates.ts`.

1. `memo`: always write the computed value and trigger, with no `Object.is` check. Failed: the chain, the diamond, and both page properties (MOD-06).
2. `queue`: put every memo in rank 0 of its level (so the order of rank is lost and memos run in the order queued). Failed: both page properties. The seven fixed shapes still passed, since their queue order is already the rank order. The generated graphs find it.
3. `flushEffects`: run each effect twice. Failed: all nine tests (MOD-02).
4. `writeSlot`: drop the `Object.is` check, so an equal write triggers readers. Failed: all nine tests (MOD-06).

Mutations of the model (`model.ts`), restored by hand:

5. `runPass` counts every write as a change: `model.test.ts` fails with "MOD-06: an equal write ran a reader".
6. `runPass` runs the memos in reverse order: `model.test.ts` fails with "MOD-01: the end state differs from a fresh evaluation" and the diamond test.

## Rows

- Covered: ORD-05 (with `invariants-update-order`), ORD-25 first half, MOD-01 to MOD-06.
- ORD-25 second half ("reads inside a batch see the writes made so far") is not covered: the pages of this node only write in the handler. `invariants-update-order` can add a handler that reads a memo after a write. The row also names `runtime/batch.ts`, which is the data batching of server reads (`batched`), not the pass. The statement talks about the pass of `updates.ts`.

## Review round (fresh review)

- Added `compiler.test.ts` (readers and ranks in `g`, all 2035 graphs), `drive.ts` and `runtime.test.ts` (the real `set`, `pass`, `memo`, `effect` with a module and a scope made by hand, no page), as the review asked. No mismatch with the model.
- `property/support/source.ts` now prints `$memo(...)`. `property/support` and `property/resume-roundtrip` still pass.
- Inventory: ORD-25 source is now `updates.ts` `pass` and `settle`; reads inside a pass are ORD-02. ORD-07 is linked from `model.md` and `outcome.md` as the order that the code has today.
- `conformance.test.ts` ORD-25 now compares the markup read from each of the two pages.
- Mutations of this round (in `updates.ts` and `codegen/client.ts`, restored with `git checkout -- <path>`): 7. `queue`: every memo in rank 0. `runtime.test.ts`: both tests failed in 0.5 s (MOD-05 and MOD-04). This shows that the drive is not vacuous. 8. `codegen/client.ts` `name`: memo names count down (`m${1000 - id}`). `compiler.test.ts` failed with "rank of m1 ... expected 997 to be greater than 998".
