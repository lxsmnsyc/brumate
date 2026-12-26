# Outcome: remove-tree-changes

## Built

- `treeChanges`, `treeChanged` and its call in `addScopes` are gone from `packages/brumate/src/runtime/client/scopes.ts` and `resume.ts`.
- The SCP-09 tests and their `snapshot` and `differs` helpers are removed from `test/property/scope-lifetimes-gaps/ids.test.ts`. The SCP-07 tests stay, and the file comment describes their model.
- The SCP-09 row is removed from `invariants-inventory/inventory.md`. Its counts table now has 20 `scopes` rows.
- A search for `treeChange` finds nothing in `packages/brumate/src`, `website/docs`, `docs/` outside the roadmaps, or the built `packages/*/dist`. The roadmap files that name it are records of past work.

## Proof

Not a fix node.

## Deviations

- No changeset: the counter had no reader, so no behavior changes.

## Stubs left

- None.

## Gotchas

- `test/property/scope-lifetimes/late.test.ts` is flaky under load on the base (229a038e) too. With 12 copies at once, 27 of 36 runs failed on the base and 25 of 36 on the branch. Both messages, `up and down of 1` and `waiters: expected +0 to be N`, show on both sides. Alone, 15 of 15 runs passed on each side.
- The counts table of the inventory was already wrong before this node: the `stream` and `request` numbers and the total are lower than the rows in the file.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test property/scope-lifetimes-gaps`: 7 files, 21 tests pass.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- Full `brumate` suite with `--maxWorkers=3`: 206 files and 4280 tests pass, 2 expected failures, 2 skipped. With the default workers and other agents running, timing tests fail (see Gotchas).
- `pnpm bench --only brumate --scenario todos`, base 229a038e then branch, after `pnpm build` on each:

| gzip JS           | base     | branch   |
| ----------------- | -------- | -------- |
| before `load`     | 15,365 B | 15,345 B |
| all files in dist | 35,903 B | 35,886 B |

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
