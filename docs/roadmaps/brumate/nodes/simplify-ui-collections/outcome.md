# Outcome: simplify-ui-collections

## Built

Repeated code of the collection parts is now in two files that the package does not export (`"./internal/*": null` in `packages/ui/package.json`). Importing `@brumate/ui/internal/collection.ts` or `internal/row.brm.ts` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

- `packages/ui/src/internal/collection.ts`: `listKeys`, `findByKey`, `listEnabledKeys`, `commitKeys`, `selectInRange`, `findRow`, `isField`, `moveAcross`, `tabOut`, `sendItemAction`.
- `packages/ui/src/internal/row.brm.ts`: `createRow`, used by GridListItem, Row and TreeItem.

Net lines removed in `packages/ui/src`: 199 (651 removed, 452 added, of which about 271 are in the two new files).

| File (`packages/ui/src`) | added | removed |
| ------------------------ | ----- | ------- |
| GridList.brm             | 45    | 142     |
| Tree.brm                 | 38    | 93      |
| TreeItem.brm             | 14    | 75      |
| GridListItem.brm         | 11    | 74      |
| Row.brm                  | 11    | 74      |
| ListBox.brm              | 23    | 58      |
| Table.brm                | 18    | 46      |
| ComboBox.brm             | 5     | 27      |
| Autocomplete.brm         | 3     | 16      |
| Select.brm               | 3     | 16      |
| TagList.brm              | 4     | 12      |
| Menu.brm                 | 2     | 9       |
| TagGroup.brm             | 3     | 9       |
| internal/collection.ts   | 149   | 0       |
| internal/row.brm.ts      | 122   | 0       |

Rows of the candidate list:

- `row.brm.ts`: done. Each row computes its own `disabled` (Row also reads `list.isDisabled`), passes its own selector (Row: `[tabindex]:not(td, th)`) and its own action for a press with nothing selectable (TreeItem opens and closes the row).
- `passFocus`, `trackFocusIn`, `trackFocusOut`: done. `TagList.focused` and the `focusIn`/`focusOut` of GridList and Tree stay, as the row says.
- `findByKey`: done in ComboBox, Autocomplete, Select (`remember` and `keyDown`) and GridList. `windowed.focusKeyIn` keeps its loop: `internal/collection.ts` imports `windowed.ts`, and the import back is a cycle that oxlint rejects.
- `listKeys`, `listEnabledKeys`, no `keysFrom`: done. Table keeps its own `enabledKeys`, and Tree keeps `findEnabledKeys`.
- `findRow`, `moveAcross`, `tabOut`, `isField`: done. Tree's field test was the same as GridList's. Table's differs and stays.
- `selectInRange`: done in GridList, ListBox, Table and Tree. It reads the keys once for both ranges.
- Key ladder to `getKeyMovement`: done. A field still keeps Home and End.
- `commitKeys`: done in all six places. Table keeps its `isDisabled` guard, and ListBox compares with `chosen`.
- Tree `focusIn` branch, Table `global`, `itemaction` on Enter: done. Unused imports of `findItems` in Tree went too.

## Deviations

- The helpers are in `internal/`, not in `collection.ts`, because `collection.ts` is public.
- New test in `packages/ui/test/tree.test.ts`: a range with Shift and the arrow keys in a Tree. No test showed Tree's shift selection. It passes on the base commit (the base sources) and on this branch.

## Stubs left

None.

## Gotchas

- The order of the state records of a row changed, because `createRow` sets the checkbox group and selection indicator contexts together, before the button context. The number of records is the same, and a page is 0 to 9 bytes larger. Client JS of a page is about 800 bytes smaller with gzip.
- Before this node too: after the anchor row of a range is removed, a Shift click selects only the clicked row, until a press without Shift sets a new anchor.
- `internal/collection.ts` cannot be imported by `collection.ts` or `windowed.ts` (import cycle).

## Proposed learnings

None.

## Verification

- `packages/ui`: `npx vitest run --maxWorkers=2`. Base: 88 files, 938 passed, 1 expected fail. Branch: 88 files, 939 passed, 1 expected fail. One earlier branch run under load had a timeout in `field-stores.test.ts` and a failed wait in `resize.test.ts`; both passed alone and in the next full run.
- No snapshot changed.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- `pnpm e2e --only ui`: 62 passed, 0 failed (branch only; the base was not run)
- todos bench: not run, the changed code is not in that app.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured medium: GridList, Table and Tree keyboard code moved, and the row's context and handlers now come from a module function.
