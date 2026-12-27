# Outcome: scope-cleanup-order

## Built

Rule (maintainer, 2026-12-16, decisions.md): when a block closes, the cleanup of a component or row runs after the cleanups of everything inside it. Siblings run in the order of the markup, also after rows moved. Both paths agree.

- `packages/brumate/src/runtime/client/scopes.ts`: `destroy(scope, ranks?)` destroys its owned components and children first, then runs its own cleanups (each deleted as it runs, so `removeScope` is as before). `destroyNodes` scans the closing range, gives each scope the place of its last marker (a scope that holds or contains another gets a place just after it), and passes that map down to `destroy`, so no module state is left behind when a cleanup throws. A scope with no owned component and no child skips the member list. `removeBlock` puts the body scopes into the same pass (new `keep` argument). Without the order of a closing block, `destroy` destroys a component after the components it holds (`t`).
- `packages/brumate/src/runtime/client/lists.ts`: rows that leave, the clear-all path and the parked rows go through `destroyNodes` with their own range.
- `packages/brumate/src/runtime/client/inserts.ts`: a replaced scope goes through `destroyNodes` as an extra, so it is ordered with the scopes of the range.
- `packages/brumate/src/runtime/client/waits.ts`: the hold swap calls `removeBlock(scope, kinds, start, end, made)`.
- `packages/brumate/test/property/scope-lifetimes/`: `it.fails` is a plain `it`; the old-order `describe` is removed. The page has `tail` and `end` leaves and an `after<row>` leaf. `Model.closing()` gives the closing order (box last). New tests: rows moved and removed (property test and two fixed cases).
- `website/docs/effects.md`: the closing rule.
- `.changeset/scope-cleanup-order.md`: patch for `brumate`.

## Proof

- base: e336b832, `pnpm --filter brumate test property/scope-lifetimes` with the children-first tests: 4 of 7 fail (the plain `it`, the moved-rows property test, the two fixed cases). Shrunk case: boxed, server-rendered, one toggle: got `box, top, tail`, expected `top, tail, box`.
- previous branch commit 48184db0 (parents first, markup order): the same 4 fail with the same shrunk case.
- branch: same command: 7 of 7 pass. Without `destroyNodes` ranking, rows with a leaf after the inner block close in the wrong order (checked with the base `lists.ts`).

## Deviations

- `lists.ts` and `waits.ts` changed, outside the owned paths, because the order must hold on the row paths and on the hold swap.
- `website/docs/effects.md` changed by the maintainer's rule.

## Stubs left

- None.

## Gotchas

- The order of a closing block comes from the markers of the range being removed. A bare `destroy(scope)` from another caller has no range and uses owned components then children, with a component after the components it holds. Mixed siblings (component, block, component) can be out of markup order there.
- Scope IDs do not follow the markup on the server (a render of the boxed page gives box 0.1, top 0.2, tail 0.3, end 0.1.0), so a bare `destroy` cannot sort by ID.
- A component whose own markers are all before its children takes the place of its children only if they are linked to it (`t`).
- A row that leaves a list is scanned once, and its `above` set is built for each row. Not cached; the chain is short.
- No test covers the replaced-scope path in `inserts.ts`.

## Proposed learnings

- A destroy walk runs the cleanups of a scope after those of what is in it | children first, Svelte 5 | packages/brumate/src/runtime/client | yes, the scope-lifetimes property test

## Verification

- `pnpm --filter brumate test`: 132 files, 3856 tests pass.
- `pnpm --filter @brumate/ui test`: 82 files pass (two load flakes in one full run, `context-menu` and `preview`, pass alone).
- `pnpm lint`: no new warnings. `pnpm format:check` and `pnpm typecheck` pass. `pnpm --filter website check:samples`: 72 samples, 0 problems.
- Size, `pnpm bench --only brumate --scenario todos`, JS before `load` gzip: base 15,025 B, branch 15,176 B (+151 B), inside the 0.3 kB budget. A leaf fast path in `destroy` changes it by 3 B.
- Cost of closing a `#for` of rows that each own a component and hold an `#if` (temporary happy-dom test, since removed), destroy step only: 1000 rows, 5 runs: base 29, 32, 33, 33, 30 ms (median 32), branch 40, 39, 39, 40, 44 ms (median 40), about +25% (the machine was busier than for the earlier 37 to 39 ms runs). 5000 rows, 3 runs (opening the page takes minutes): base 499, 534, 637 ms (median 534), branch 530, 621, 636 ms (median 621), about +16%. The DOM removal in happy-dom is slower than the destroy step and is not in these numbers.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium. The destroy order of every scope changes. Brumate and ui suites pass.
