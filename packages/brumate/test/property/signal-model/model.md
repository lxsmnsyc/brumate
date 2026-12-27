# Model of the signal graph and the update pass

This is the model that `model.ts` runs and `invariants.ts` checks. It is small so that a person can read it whole. The names in the TLA+ blocks are the ones in the code.

## What it models

A component has `S` states, `M` memos and `E` effects. A node is a state, a memo or an effect. Each memo and each effect reads a non-empty set of earlier nodes (states and memos for an effect). A pass is one handler: a list of writes to states, then the update.

Sources of the rules:

- Ordered updates, built in #282 (`docs/proposals.md`, "Ordered updates"): a write queues the updates that read its slot, each once, and runs them by rank, memos in the order of declaration.
- `docs/decisions.md`: "Effects run after the other updates of a write, once each, so they see the new markup and every new memo value."
- `docs/roadmaps/brumate/contracts/update-pass.md`: a handler is a pass, memos are eager, effects wait for the end of the pass.
- A write of a value that `Object.is` finds equal to the current one changes nothing.

## State and step

```tla
CONSTANTS S, M, E, Range
Nodes     == 0 .. S + M + E - 1
reads     == [n \in S .. S + M + E - 1 |-> SUBSET (0 .. n - 1) \ {{}}]   \* earlier nodes only
Fn(vals)  == (Sum(vals)) % Range                                         \* the function of every memo

Settled(st) == the values of memos that a fresh evaluation gives from the states st

VARIABLES val, changed, runs
Init == /\ val = Settled(init) /\ changed = {} /\ runs = <<>>

Write(s, v) == /\ val[s] # v
               /\ val' = [val EXCEPT ![s] = v]
               /\ changed' = changed \cup {s}

RunMemo(n) == /\ \E r \in reads[n] : r \in changed
              /\ runs' = Append(runs, <<n, [r \in reads[n] |-> val[r]]>>)
              /\ val'[n] = Fn(inputs)
              /\ changed' = IF val'[n] # val[n] THEN changed \cup {n} ELSE changed

RunEffect(n) == the same, without a new value

Pass(writes) == all Write steps, then RunMemo(n) for each memo in the order of n,
                then RunEffect(n) for each effect in the order of n
```

A write that equals the current value is a step that does nothing (`val[s] # v` fails). A memo that gets the same value again does not mark itself changed, so its readers do not run.

## Invariants

Each is checked on every pass of the bound by `checkPass` in `invariants.ts`. The oracle is `Settled`, a fresh evaluation, not the code of `runPass`.

```tla
MOD01a == val = Settled(states of val)                      \* the end state is the settled one
MOD01b == \A r \in runs : r.inputs = reads of r.node under Settled(final states)   \* no glitch
MOD01c == \* all memo runs come before all effect runs, and a run comes after each run that it reads
MOD02  == \A m, n \in 1 .. Len(runs) : m # n => runs[m].node # runs[n].node         \* once per pass
MOD03  == Len(runs) <= M + E                                \* a pass ends: the rank of a node is above the rank of the nodes it reads
MOD04  == \A order \in Permutations(writes to distinct states) : Pass(order) = Pass(writes)
MOD06a == \A n : reads[n] differ between the start and the end => n \in runs   \* no missed run
MOD06b == (every write puts back the current value) => runs = <<>>             \* no run without a change
ORD25  == the end state of Pass(writes) = the end state of one pass per write
```

MOD-03, termination, holds by construction: the loop of a pass visits each memo once and each effect once, and a node reads only earlier nodes, so the graph has no cycle. `enumerateGraphs` yields only such graphs, and `model.test.ts` checks the shape of every graph. A loop needs a write inside an effect, which the model does not have (BRM187 and its test cover it).

ORD-05 (the diamond) is the graph `{ states: 1, memos: [[0], [0]], effects: [[1, 2]] }`. It is one of the enumerated graphs, a named test, and a named shape of the conformance test.

## The bound

- Graphs: 1 to 5 nodes, at least one state, nodes in the order states, memos, effects (symmetry reduction: the three kinds do not mix, and the reads of a node are a set). 2035 graphs.
- Values: every state and memo holds a number of `0`, `1` or `2`. A memo is the sum of what it reads, modulo 3, so equal values after a change are common.
- Writes: every list of up to 4 writes to any state with any of the 3 values (a list may write one state twice).
- Starts: the states all `0`, and the states `1, 2, 0, 1` in order.
- 8 446 406 passes in all. The check takes about 11 seconds.

## What covers the model and what covers the runtime

| claim                                                                                                                     | checked on                                                                                               | by                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| MOD-01 to MOD-04, MOD-06, ORD-25 for every graph and list of up to 4 writes of the bound                                  | the model only                                                                                           | `model.test.ts` with `invariants.ts`                                                   |
| The compiler lists the direct readers of each slot in `g`, and ranks a memo above the memos it reads, for all 2035 graphs | the compiler                                                                                             | `compiler.test.ts` (no DOM)                                                            |
| MOD-05 (runs, memo order, effect set, end values) for all 2035 graphs, 2 starts, lists of up to 2 writes                  | the real `set`, `pass`, `memo`, `effect` of `updates.ts` with a module and a scope made by hand, no page | `runtime.test.ts`, `drive.ts`                                                          |
| MOD-04 (any order of writes to different states, 2 or 3 writes)                                                           | the same runtime drive, one pass per order                                                               | `runtime.test.ts`                                                                      |
| End to end (compile, render, resume, click): runs, order of memos, set of effects, markup, ORD-25                         | a page in happy-dom                                                                                      | `conformance.test.ts`: 7 named shapes and two properties of at most 40 generated cases |

The drive builds the table `g` and the update functions as the compiler writes them (a memo calls `memo`, an effect calls `effect`, the rank is the number in the name). It does not run the code of the compiler, so `compiler.test.ts` is what links the table of the compiler to the same rules. Lists of 3 and 4 writes run on the model only; on the runtime they run only in the generated page cases and in the permutation check (3 writes).

## What the bound does not cover

- More than 5 nodes, more than 4 writes in a pass, or values other than 3.
- Dynamic reads (a memo that reads a different set in each run), async memos and effects, `$gate`, `$debounced`, `$isPending`, `$optimistic`. These belong to `invariants-update-order` and `invariants-block-machines`.
- Several components (props, `$bind`, contexts) and the depth order of scopes. The model has one scope.
- An effect that writes. Such a pass starts another pass, and the rule is BRM187.
- A read of a memo inside the handler (the memo computes at once). The page of the conformance test only writes in the handler.
- The order of effects. Inventory row ORD-07 states what the code does today (after every memo and binding, deepest scope first, in the order they were first scheduled), and no decision fixes it, so it is an open decision. The model puts effects in the order of declaration, and the runtime tests compare the effects of a pass as a set until the decision is made.
- The server. Memos there are lazy and on the client they are eager (see `docs/decisions.md`); the model is the client.
