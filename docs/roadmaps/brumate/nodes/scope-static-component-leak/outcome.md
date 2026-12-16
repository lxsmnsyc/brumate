# Outcome: scope-static-component-leak

## Built

- `blocks.ts`: `insertedScopes`, a WeakMap from the node before which markup went in to the live scopes that the client made for that markup.
- `insert.ts`: `insertHTML` records the `rendered` scopes under that key, dropping gone scopes first. It takes a `track` flag; the inserts of list items pass `false`, since an item owns its scopes.
- `scopes.ts`: `takeInserted(key)` returns and drops the record. `destroyNodes` destroys the scopes of its `end` with those it finds by markers.
- Tests in `test/resume.test.ts`: a block that opens and closes, the items of a list (add, drop, clear), and an insert that fills an element with children, with fixtures `staticLeak.brm`, `staticRows.brm`, `staticInsert.brm`, `StaticHolder.brm`, `StaticLeaf.brm`. Changeset: patch for `brumate`.

## Proof

- base: 92adf321, `pnpm --filter brumate test resume.test.ts -t "nothing that changes"` fails (3 scopes, 2 expected).
- branch: same command passes; the scope count is constant over 4 open/close rounds and equals the scope of the page.

## Deviations

- An insert at the end of a parent (no end marker) records nothing. A parent-keyed record was tried and removed: the element-content insert test passes without it, for children (their owner destroys them) and for a template value (the template scope destroys its components). No `.brm` input found where it frees a scope.

- The brief says to pass `rendered` as `extra`. `rendered` is cleared at each insert, and the block closes later, so the scopes are kept per end node in `insertedScopes` and `destroyNodes` reads them itself. Cleanups still run children first, as `destroy` does.

## Stubs left

- None.

## Gotchas

- The entry of a node is dropped only when a block or insert destroys through it. A block that never closes keeps its entry until the end node is collected.
- `feat/invariants` rewrote `destroyNodes` (a 4th parameter `extra` for the body scopes, ranks, children-first order). This change edits the first lines of `destroyNodes` and adds `takeInserted`, so the merge needs a hand step: take the held scopes into the `inside` set before ranking, and keep its order.
- The `it.fails` pin in `test/property/scope-lifetimes/context.test.ts` flips to `it` when main is merged into `feat/invariants` (orchestrator).

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 131 files passed. `npx oxlint` (no new warnings), `npx oxfmt --check`, `pnpm typecheck`: pass.
- todos, `pnpm bench --only brumate --scenario todos`: client JS emitted in dist 97.4 kB / 33.6 kB gzip on base, 97.6 kB / 33.7 kB with the fix; JS before `load` 14.8 kB gzip on both. Within 0.3 kB.

## Size

- Estimated M, actual S. The runtime route needed three small edits.
- Risk estimated medium, measured medium. A scope in `rendered` is destroyed with its block. No early destroy was found by probing (blocks, nested blocks, list churn); no test proves none exists.
