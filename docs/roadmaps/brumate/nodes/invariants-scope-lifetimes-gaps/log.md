# Log: invariants-scope-lifetimes-gaps

- Base: `origin/feat/invariants` (f442d31d). Nothing of this node existed. SCP-08 already had its cover (`lifetimes.test.ts` `checkTree`) and SCP-10 had `context.test.ts`, so both are left alone. Done here: SCP-07, 09, 11, 13, 14, 15, 17, 18, 19.
- The folder is `packages/brumate/test/property/scope-lifetimes-gaps/`. Model tests run on the runtime with no page: `ids.test.ts` (SCP-07, 09), `browser-made.test.ts` (SCP-14, 15, 19), `children-ready.test.ts` (SCP-11), `context-repair.test.ts` (SCP-13), `route-drop.test.ts` (SCP-18, `b-drop`). `page-leave.test.ts` opens the host page of `scope-lifetimes/pages.ts` (SCP-17, SCP-18 `removeRoot`, SCP-09 on resume).
- `scope-lifetimes/lifetimes.test.ts` keeps `run` and `applyStep` local, so a test file cannot import them. `page-leave.test.ts` has a short driver of its own that uses `Model`, `buttons`, `prepare` and `open` by import.
- A page test must import the runtime after `open`: `open` calls `vi.resetModules()` and the loader gets fresh modules. `page-leave.test.ts` uses dynamic imports after `open` for that reason. `route-drop.test.ts` is a file of its own, since `ready` of `client-routes.ts` binds the core of the module instance that exists when the file loads, and a reset before it would split the two.
- `scopes.ts` keeps `owner` (set by `setOwner`) in a module variable. `resetRuntime` in `harness.ts` clears it with `setOwner(undefined)`. Without that, a case that stopped between `setOwner` and its component gave the owner to the next case. Compiled code calls `setOwner` right before the component, so this does not leak on a page.
- `treeChanges` has no reader in `src` (a search of `src/runtime` finds only the three increments in `scopes.ts`). The docs say `run` uses it to know that cached descendants are old, but no cache exists now. The property checks the stated contract: a list of descendants that changed means the count went up.
- A `Proxy` that stands for a module needs a `then` that is not a function, or `Promise.resolve(options.load(id))` waits for it forever (found while writing `children-ready.test.ts`).
- `templateNodes` is a `WeakMap`. The test checks the type and that entries go with a destroy by range. It cannot see an entry go with its node without a collector.
- Page properties run at `max(10, FC_RUNS / 4)` cases, at most 100. A case opens a page and takes 20 to 60 ms.

## Mutations

Each mutation was made in `packages/brumate/src`, the folder run, and the file restored with `git checkout -- <path>`.

| Row    | Mutation                                                                               | Result                                                             |
| ------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| SCP-07 | `resetIds` restarts at -2                                                              | caught (ids, page-leave)                                           |
| SCP-07 | `createScope` counts up (`nextId++`)                                                   | caught                                                             |
| SCP-09 | `createScope` does not count                                                           | caught                                                             |
| SCP-09 | `removeScope` does not count                                                           | caught                                                             |
| SCP-09 | `addScopes` does not call `treeChanged`                                                | caught (page-leave)                                                |
| SCP-11 | the marker stays after the fill                                                        | caught                                                             |
| SCP-11 | the fill renders twice                                                                 | caught                                                             |
| SCP-11 | a render with code but no scope renders at once                                        | caught after adding the `codeFirst` case                           |
| SCP-11 | `childrenReady` does not walk parents / owners                                         | caught (both)                                                      |
| SCP-13 | a repair calls `set` of the store                                                      | caught                                                             |
| SCP-13 | the sources of a scope run outside one pass                                            | caught (two runs of the update)                                    |
| SCP-13 | a scope that went still subscribes                                                     | caught                                                             |
| SCP-13 | a changed store does not write its slot                                                | caught                                                             |
| SCP-14 | the prop promise is not marked plain                                                   | caught                                                             |
| SCP-14 | `props` is kept after `setSlots`                                                       | caught                                                             |
| SCP-14 | the failure of a prop promise is not handled                                           | caught (unhandled rejection)                                       |
| SCP-15 | `createScope` does not load the module                                                 | caught                                                             |
| SCP-15 | the owner stays for later components / goes to a scope with no module                  | caught (both)                                                      |
| SCP-17 | `leavePage` keeps scopes, comments, modules gone, ids, skips cleanups, runs them twice | caught (six mutations)                                             |
| SCP-18 | `removeRoot` checks only the scope itself / removes every root                         | caught                                                             |
| SCP-18 | `leaveRoutes` clears `scopes`                                                          | caught                                                             |
| SCP-18 | `dropScopes` checks only the dropped ID / drops every scope                            | caught                                                             |
| SCP-19 | `rawNodes` marks nothing / marks the inner nodes too                                   | caught                                                             |
| SCP-19 | `destroyNodes` ignores `templateNodes`                                                 | caught                                                             |
| SCP-19 | `rawNodes` sets an entry for a scope that is not live                                  | survived: `get` gives `undefined` either way, an equivalent mutant |

| SCP-14 | `addScopes` does not mark a prop promise plain (page) | caught (promise-prop) |
| SCP-14 | `addScopes` writes the settled value into the prop slot (page) | caught (promise-prop) |
| SCP-18 | `leaveRoutes` does not reset `writes` | caught (route-drop) |
| SCP-18 | `removeRoot` keeps entries of detached nodes / drops all entries | caught (page-leave, both) |

Review fixes: the SCP-09 page check was dropped (code against code). `promise-prop.test.ts` uses `prepare` and `open` of `block-machines/harness.ts` with `lateChunks`, and imports the server module again in each case, since `open` resets modules.

Not mutated: the claim that the IDs of a server render are never negative (SCP-07). The property reads the IDs of two renders of the host, and the server has no single line to break for it.
