# Outcome: nested-windowed-for

## Built

- `nameWindow(plan, block)` in `packages/brumate/src/codegen/markup.ts` names the export that starts a window. `codegen/client.ts` (the export) and `codegen/markup.ts` (the `load=` of the HTML) use it.
- The first windowed list with an anchor number keeps `w<anchor>`. A later one with the same number is `w<anchor>_<body scope id>`. A component with one windowed list has the same names as before.
- Fixtures `test/render/windowedPair.brm` and `test/render/windowedSiblings.brm`, two tests in `test/resume.test.ts`, and `.changeset/nested-windowed-for.md` (patch).

## Proof

- base: 7044532c, `npx vitest run test/resume.test.ts -t "windowed list"`: both new tests fail, the client module does not parse (`Duplicated export 'w0'` for both fixtures).
- branch: the same command, 10 passed. The nested test scrolls both lists, updates the inner rows and then the outer rows, closes the inner lists and then the outer one. The sibling test scrolls, updates and closes each list.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- Anchor numbers start again in each scope. A name that must be unique in a module needs more than the anchor number.
- Other finding, not changed: `runtime/devtools.ts` matches only `#k<n>` as a `#client` block, so it lists the window template of a windowed list as `$client`.

## Proposed learnings

- None.

## Verification

- `pnpm build`, `pnpm typecheck`: pass.
- `test/resume.test.ts` and `test/property/block-machines/window.test.ts` on the final code, after the rebase: 765 passed, 1 expected fail.
- `npx oxlint` on the changed files: exit 0, warnings only, none on changed lines. `npx oxfmt --check`: pass.
- Package suite `npx vitest run --maxWorkers=2` in packages/brumate: 4440 passed, 6 expected fail, 1 failed. The failure is a 60 s timeout in `test/property/signal-model/model.test.ts` under load, which passes alone (4 passed).
- No runtime change, so no size measurement. `website/docs/page-format.md` does not name the `w` export.
- Not run: `pnpm e2e`.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low. Only names of a second windowed list with the same anchor number change.
