# Outcome: simplify-devtools

## Built

115 net lines removed in `packages/brumate/src/runtime`. No change to public API, and no snapshot changed.

| File (`devtools-panel/` unless named) | Before | After |
| ------------------------------------- | ------ | ----- |
| `../devtools-panel.ts`                | 643    | 654   |
| `activity.ts`                         | 614    | 606   |
| `graph.ts`                            | 802    | 761   |
| `inspect.ts`                          | 601    | 580   |
| `issues.ts`                           | 315    | 313   |
| `page.ts`                             | 382    | 381   |
| `style.ts`                            | 141    | 139   |
| `workspace.ts`                        | 168    | 117   |

- `drawGraphTab` and `chooser` are gone, with the `.toolbar` rule and the `select` selectors that only the chooser used.
- The old tab bar is gone: `Tab`, `TabDraw`, `Workspace.tabs`, `Workspace.badge`, `drawTabOf`, `findWorkspace(tab)` and `defaultTab`. `Shell.tab` is now `Shell.workspace`. `devtools-panel.ts` maps the 12 tab names of `openPanel` to the workspaces (`TAB_NAMES`), and `graph` calls `showGraph` of `inspect.ts`.
- `countOwn` is gone. `inspect.ts` uses `countScopes` of `info.ts`.
- The `.spacer` rule is gone.
- `devtools-dock-shell.test.ts` opens each of the 12 names, on a closed dock and on an open one. It passed on the unchanged code.

Rows left:

- `findRootScope` and `findRoot`: importing `client/scopes.ts` would tie the devtools chunk to the core runtime.
- `cutText` and `cutLong`: `devtools-calls.ts` is server code and `copy.ts` is browser code. A shared module costs about as much as the 3 lines it removes.
- `.code .ln`: in use. `highlightFile` with `line_numbers` writes `<span class="ln">`, so the scan row is wrong.

## Deviations

- Three differences in behavior that no product path reaches, since the only caller with a name is `state.open('errors')`: User code can reach them with `installDevtools().open(name)`, which the docs do not name.
  - An unknown name keeps the remembered or open workspace. Before, it showed the Inspect button and drew nothing.
  - Pause now holds back the redraws on changes in Activity however it was opened. Before, only under the name `log`.
  - `graph` sets the graph view once. Before, each redraw under that name set it, which the view buttons then undid by renaming the tab.
- Two tests outside the owned paths call `createShell` with a workspace ID.
- `contracts/dock-workspace-api.md` still lists `tabs`, `shell.tab`, `TabDraw` and `badge` as temporary. They are removed. The contract was not edited.

## Stubs left

None.

## Gotchas

- `reportError` opens the dock on Issues only for errors that are not from the browser.

## Proposed learnings

None.

## Verification

- `pnpm --filter brumate test devtools workbench testing`: 17 files, 162 tests passed.
- `pnpm --filter brumate test`: 234 files, 4564 passed, 5 expected failures.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `pnpm lint` (warnings only), `pnpm format:check`, `pnpm typecheck`: passed.
- Chunks of `pnpm build`, bytes and gzip bytes, base then branch: panel 168062 / 46870 then 167161 / 46634. `devtools` 25074 / 8391, `devtools-calls` 8702 / 3171 and `client` 198383 / 56050 are unchanged. The imports between chunks are the same.
- Chrome, `examples/todos` on the dev server: the four workspaces and both Inspect views draw, Pick, search, both sides, close with Escape and the button, reopen with Alt+Shift+D, and Issues with a thrown error. No console error before that error.
- Not run: `pnpm e2e` (it serves production builds, which hold no devtools) and the todos bench (no core file changed).

## Size

- Estimated M, actual S. The scan found about 125 lines.
- Risk estimated low, measured low.
