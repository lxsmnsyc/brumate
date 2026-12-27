# Outcome: invariants-update-order

## Built

Tests only, in `packages/brumate/test/property/update-order/`. No file under `packages/*/src` changed.

- `support.ts`: graph generator (`arbitraryGraph`, `arbitrarySteps`, `arbitraryChild`), printers to `.brm` (`printGraph`, `printChild`), the oracle (`evaluate`, `evaluateChild`, `dirtyNames`, `dirtyChild`), a loader for pages that import each other (`loadPages`, with `ticks.ts` written next to the pages), and the log of what memos and effects did (`readLog`, `clearLog`, `dropLog`). Memos are `$memo(tick(...))` and effects log their reads and their cleanups to `globalThis.updateLog`.
- `graph.test.ts` (invariants):
  1. Separate writes (one click each): each memo and effect that depends on a write runs once, reads the settled values (equal to a from-scratch evaluation), memos run in declaration order, every memo of the pass is done before the first effect, and an effect that ran before runs its cleanup once, before the next run.
  2. Writes of one handler (up to 3 states in one click): the same.
  3. Server against browser: the server runs each memo once with the initial state, and the HTML shows the values of the oracle, as the browser does after a write.
  4. A handler reads a memo after its writes (memos of state only): the read returns the new value, and the run counts hold.
  5. A write in an effect (memos of state only): no memo or effect reads a mix of the state before and after the effect's write, a node runs at most twice, its last run reads the settled state, and every run follows the cleanup of the run before it.
- `props.test.ts`: a child with props that are parent states or memos, child memos and effects: a child memo that reads several props runs once with every prop new, parent memos finish before child memos, child effects run before parent effects, and the server renders the child with the initial values.
- `reads.test.ts`: a handler that writes, reads a memo, writes again and reads again sees each write made so far, and the last run of a memo reads the settled state.
- `reads-driven.test.ts`: drives the runtime without a page through `signal-model/drive.ts`: a handler writes, then reads memo k with `get`, for every graph of up to 5 nodes, both starts, every single write and every memo. Each memo must run once with settled inputs. A control over graphs whose memos read only state passes. The run over all graphs is pinned `it.fails` and is the main regression for the class.
- `bind.test.ts`: a child writes two props bound with `$bind` to states of the parent (upward writes, ORD-13), and a child binding that writes a bound prop during the pass queues a parent memo that must still run.
- Wide properties in `graph.test.ts` (`FC_WIDE=1`): memos that read memos, for handler reads and for writes in an effect, plus two `it.fails` with seed 1 and 50 runs.
- Pinned counterexamples, as `it.fails`: see Proposed fix nodes.

## Proposed fix nodes

- id: `fix-settle-reentrancy`, area: `packages/brumate/src/runtime/client/updates.ts` (`settle` at line 874, `get` at line 46, `queue` at line 995 re-adds the scope to `dirty`).
- Cause guess: `get` calls `settle(scope)` when `dirty.size > 0 && !draining`. `settle` computes the waiting memos in rank order. While `m1` computes inside it, `m1` reads `m0`, which calls `get`, and `queue` has put the scope back in `dirty`, so `settle` runs again inside the compute of `m1`. The inner run computes `m2` (rank 4, reads `m0` and `m1`) before `m1` has written its new value.
- Input 1 (handler): `m0 = s0`, `m1 = m0`, `m2 = m0 + m1`, handler writes `s0` then reads `m2`. Test: `computes a diamond memo once when a handler reads it after a write` in `graph.test.ts`.
- Input 2 (effect): `m0 = s1`, `m1 = m0`, `m2 = s0 + m1`, `m3 = m0 + m1`, an effect that writes `s1 = s0 * 10`, an effect that reads `m2`, then a write of `s0`. Test: `does not run a memo with a half-updated diamond after a write of an effect`.
- Expected: `m2` (or `m3`) runs once, after `m1`, with `m1` new. Found: `m2` runs twice, the first time with `m0` new and `m1` old (values 2 and 3 where the new `m1` is 4). In input 2, `m3` runs with `[11, 3]` before `[11, 13]`.
- The result of the page is right in the end. The glitch is visible to the memo body (a body that throws on an inconsistent pair fails) and costs a second run.
- Both tests are `it.fails`: they pass today and fail the moment the bug is fixed, then become plain `it`.
- Main regression: `reads-driven.test.ts`. First case found: `m0 = s0`, `m1 = s0`, `m2 = m0 + m1`, states `[0]`, write `s0 = 1`, handler reads `m0`. Expected: `m2` runs once with `1,1`. Found: `m2` runs with `1,0` and then `1,1`.
- The fix node must also remove `flat` from the generators in `graph.test.ts` and the `FC_WIDE` flag, make the two wide properties run always, and turn the two pinned-seed `it.fails` (seed 1, 50 runs) into plain `it`.

## Deviations

- None in the code. The effect order inside one scope is not checked, because the docs do not fix it (queue order, see the log).
- The default generated properties for handler reads and for writes in an effect draw memos that read state only (`flat`). The wide form (memos of memos) runs with `FC_WIDE=1` and fails today. A pinned seed (seed 1, 50 runs) gives a stable `it.fails`.
- `packages/brumate/test/property/signal-model/drive.ts` (landed node, test only) widened: `drive` takes an optional `read` node that the handler reads with `get` after its writes. `model.ts` is unchanged. The signal-model suite did not read a memo inside a pass, which is why it missed the re-entrancy bug over its 2035 graphs.
- `loadPages` removes its temp folder when a compile fails.

## Stubs left

- None.

## Gotchas

- Page properties run `FC_RUNS / 8` cases (13 by default), since each case compiles and resumes a page. `FC_RUNS=2000` runs 250.
- `loadPages` is local to this folder because the harness `loadPage` takes one source. Pages that import each other need the files on disk.
- Always stop the page in `finally`. A case that fails and is shrunk leaves loaders on the document otherwise, and later cases see old handlers.
- A property that loads pages needs `300_000` as the test timeout.

## Proposed learnings

- A property that must fail today is a fixed spec under `it.fails`, not a generated property | a smaller run count can miss the case | packages/brumate/test/property | no

## Claims and where they are checked

| Claim                                                                             | Model (`invariants-signal-model`) | Runtime without a page                     | End-to-end page (`update-order/`)                           |
| --------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| Memos run once per pass, in rank order, after what they read (ORD-01, 03, 04)     | yes                               | not here                                   | `graph.test.ts`                                             |
| Effects run after all memos, once per pass, cleanup before rerun (ORD-07, 08, 09) | yes                               | not here                                   | `graph.test.ts`, `props.test.ts`                            |
| Diamond shows no mix of old and new values (ORD-05)                               | yes (writes only, no reads)       | `reads-driven.test.ts` (pinned `it.fails`) | `graph.test.ts` (pinned `it.fails`)                         |
| Reads in a handler see the writes so far (ORD-02, ORD-25 second half)             | no                                | `reads-driven.test.ts`                     | `reads.test.ts` (write, read, write, read), `graph.test.ts` |
| Cross-component props change in one pass, down and up through `$bind` (ORD-13)    | no                                | not here                                   | `props.test.ts`, `bind.test.ts`                             |
| Server memo equals browser memo (STR-12)                                          | no                                | not here                                   | `graph.test.ts`                                             |
| Write in an effect settles (ORD-06)                                               | no                                | not here                                   | `graph.test.ts`                                             |

Rows not covered here:

- ORD-10, 12, 15, 16, 17, 22: existing tests guard them (`resume.test.ts` BRM187 at lines 2293 and 2317, `async-effects.test.ts`, `call-now.test.ts`, `pending-read.test.ts`). The inventory says "existing guard only".
- ORD-14, 18, 19, 20 and BLK-16: uncovered. The inventory names the proposed node `invariants-update-order-gaps`.
- ORD-24: partly. Parent before child is checked; provider depth is not.

## Mutations

Each was applied to `updates.ts` and reverted with `git checkout`.

- `get` never calls `settle`: caught by `reads.test.ts` and `graph.test.ts`.
- The effect does not call the previous cleanup: caught.
- `settle` leaves the memo queued, so it runs twice in a pass: caught.
- Effects of the shallowest scope first (`levels` not reversed): caught by `props.test.ts`.
- `depth = 0;` commented out in `drain`: caught by the child binding case in `bind.test.ts` (the first `bind.test.ts` case, a handler write into the parent, did not catch it, since all writes are queued before `drain` starts).

## Verification

- `pnpm --filter brumate test property/update-order property/signal-model`: 25 passed, 5 expected fail, 2 skipped (`FC_WIDE`), about 19 s.
- `FC_RUNS=2000`: the same counts, 166 s. Page properties run `FC_RUNS / 8` cases (250).
- `oxlint` on the folder, `pnpm format:check` and `pnpm exec tsc --noEmit` in `packages/brumate` pass.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
