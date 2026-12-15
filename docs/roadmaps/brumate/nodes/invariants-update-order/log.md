# Log: invariants-update-order

- Effects do not run when a page resumes. The first run comes with the first change of a read.
- Order of effects inside one scope is the order they were queued (`flushEffects`, `pendingEffects`), not the order of declaration. The docs fix only "after every memo, deepest scope first". The tests check the set of effects, not their order.
- Memos of one scope run in order of declaration (rank), once each. This holds for writes in and out of a handler that writes several states.
- Cross-component props: no counterexample. A child memo that reads two props that change together runs once with both new values (`#282`).
- Counterexample found: `settle` (updates.ts:874) runs from `get` when `dirty.size > 0 && !draining`. A memo computing inside `settle` that reads another memo calls `get`, which calls `settle` again, and that runs a waiting memo of a higher rank whose input is the memo that computes. Seen from a handler that reads a memo after a write, and from an effect that reads a memo while another effect of the same batch wrote a state.
- A failing generated property cannot be `it.fails`: a smaller run count can miss the case. The pins are fixed specs. The generated properties that cover the same area use memos that read only state.
- Each case compiles and resumes a page (about 0.5 s), so page properties run `FC_RUNS / 8` cases (13 by default).
- Rerun on the current base (3a763414): the two `it.fails` pins still fail as expected, so the `settle` re-entrancy glitch stands.
- Added `reads.test.ts`: a handler writes, reads a memo, writes, reads, writes, reads (ORD-25 read half). It passes.
- Mutations on `updates.ts`, all caught and reverted: no `settle` in `get`; no cleanup call in `effect`; `settle` keeps the memo queued; `levels` not reversed for effects. No mutation survived.
- Runs: default 8 s, `FC_RUNS=2000` 156 s. `pnpm --filter brumate build` was needed before `tsc --noEmit` (dist missing in the worktree).
- Review fixes: `reads-driven.test.ts` (signal-model driver reads a memo in a pass; finds the re-entrancy bug), wide `FC_WIDE=1` properties and pinned-seed `it.fails`, `bind.test.ts` (upward writes), temp folder cleanup in `loadPages`, inventory cover notes.
- A handler that writes `a`, reads `b`, then writes `b` runs the child memo twice: the read settles the memos early. That is ORD-02 working, not a bug. `bind.test.ts` reads both before it writes.
- The mutation `depth = 0;` removed in `drain` survived the handler-write case and was caught by the case where a child binding writes a bound prop during the pass.
