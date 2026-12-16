# Outcome: invariants-scope-lifetimes-gaps

## Built

Property tests for the scope rows that no test named, in `packages/brumate/test/property/scope-lifetimes-gaps/`. SCP-08 and SCP-10 already had a cover and are not repeated.

| File                     | Rows                                                          |
| ------------------------ | ------------------------------------------------------------- |
| `ids.test.ts`            | SCP-07, SCP-09                                                |
| `browser-made.test.ts`   | SCP-14, SCP-15, SCP-19                                        |
| `children-ready.test.ts` | SCP-11                                                        |
| `context-repair.test.ts` | SCP-13                                                        |
| `page-leave.test.ts`     | SCP-17, SCP-18                                                |
| `route-drop.test.ts`     | SCP-18 (`b-drop`, writes after `leaveRoutes` and `leavePage`) |
| `promise-prop.test.ts`   | SCP-14 (a compiled page)                                      |
| `harness.ts`             | shared helpers                                                |

Where each claim reaches:

| Row    | Model (runtime, no page)                                                                                                                 | Runtime on a resumed page                            | End-to-end page                                                                                                           |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| SCP-07 | `createScope` IDs count down from -1, no reuse, `resetIds`                                                                               | `leavePage` gives -1 again (`page-leave`)            | IDs of server renders are never negative                                                                                  |
| SCP-09 | the count rises on create, remove, destroy; a changed descendant list rises it                                                           | none (the page check was dropped, see Deviations)    | none                                                                                                                      |
| SCP-11 | marker, one render per insert, code before scope, `childrenReady` walk                                                                   | none                                                 | none (no compiled page)                                                                                                   |
| SCP-13 | one pass per scope, no `set`, gone scope, later writes                                                                                   | none                                                 | none: `same-data.test.ts` plus the fake-module property (a compiled fixture with a `$store` from a context was not cheap) |
| SCP-14 | `setSlots` keeps prop promises, replaces others                                                                                          | the slot stays a promise after the stream settles it | a parent streams a promise prop and the child awaits it (`promise-prop.test.ts`)                                          |
| SCP-15 | one load per module, owner for the next component only                                                                                   | none                                                 | none                                                                                                                      |
| SCP-17 | none                                                                                                                                     | `leavePage` after random steps on the host page      | same (the page is the host)                                                                                               |
| SCP-18 | `removeRoot` forests (also the index entries of detached nodes), `b-drop` forests, `leaveRoutes` keeps scopes and forgets earlier writes | `removeRoot('0')` on the host page, markup stays     | none                                                                                                                      |
| SCP-19 | marks on top nodes, destroy by range finds clone scopes                                                                                  | none                                                 | none                                                                                                                      |

## Proof

No counterexample. All properties pass at the default run count and at `FC_RUNS=2000`. See `log.md` for 30 mutations of `src`: all caught but one equivalent mutant.

## Deviations

- SCP-19 "the entry goes when the node goes" is checked only as a `WeakMap` type. An entry going with a collected node cannot be seen without a collector.
- SCP-07 "never equal a later server ID" is checked on two renders of the host, not on every server path.
- SCP-09: `treeChanges` has no reader in `src`, so the model property checks the stated contract (a changed descendant list means the count rose), not a use. A page check against the same counter was dropped: it compared code to code.
- SCP-11 and SCP-13 use fake modules and no compiled page. For SCP-13 the end-to-end cover is `same-data.test.ts` plus the fake-module property.

## Proposed fix and simplification nodes

- `remove-tree-changes` (could, simplification, area scopes): `treeChanges`, `treeChanged` and its call in `addScopes` (`resume.ts` ~221) have no reader in `src`; only tests read the counter. Remove them and drop SCP-09 from the inventory, unless a descendants cache is planned. No existing node has this cause.
- `set-owner-on-throw` (could, fix, area scopes): `setOwner` keeps the owner in a module variable until the next component with a module. If `Child` throws before `createScope` (`components.ts` ~60, ~79), the owner stays set and the next component with a module gets the wrong owner. Rare, since `createScope` is first in compiled output. Input: `setOwner(a)`, a component that throws, then a component with a module. Expected: the second has no owner. Found: its owner is `a` (read in the code, not pinned by a test). Fix: clear `owner` in a `finally` in the callers, and keep the rule that the owner waits for the next component for scopes with no module (SCP-15).

## Stubs left

- None.

## Gotchas

- A page test must `import()` the runtime after `open`, which resets modules. `route-drop.test.ts` stays in a file with no page for the same reason.
- `scopes.ts` keeps the pending `owner` in a module variable. `resetRuntime` clears it.
- `treeChanges` is dead code (see `remove-tree-changes`).
- A fake module that stands for a loaded file must not have a `then` that is a function.

## Proposed learnings

- A model test that drives `src/runtime/client/*` must empty `scopes`, `comments`, `elements`, `loads`, `timers`, `memoControllers`, `waiters`, `refs`, `modules`, `insertedChildren`, `afterInsert`, and the pending owner between cases | state leaks across cases | packages/brumate/test/property | yes (`resetRuntime`)

## Verification

- `pnpm --filter brumate test property/scope-lifetimes-gaps`: 6 files, 20 tests, about 2.6 s.
- `FC_RUNS=2000` per file (before the review fixes): ids 1.3 s, route-drop 0.3 s, page-leave 8.8 s, browser-made 19.6 s, children-ready 21.5 s, context-repair 20.9 s.
- `oxlint` on the folder, `oxfmt`, `pnpm exec tsc --noEmit` in `packages/brumate`: clean.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
