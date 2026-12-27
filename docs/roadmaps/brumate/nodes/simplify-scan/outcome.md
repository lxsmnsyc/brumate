# Outcome: simplify-scan

## Built

- [candidates.md](candidates.md): the candidates by area node, with line counts, grades and proof, and a table of code that no test runs.
- `packages/brumate/vitest.config.ts`: coverage includes `src/**`.
- About 1.67k lines can go (616 sure, 566 likely, 483 need a test), of about 104k. The story survey said 3.1k to 7.1k.
- Advice: six area nodes in place of fourteen (ui-collections, ui-color-date, ui-rest, one codegen node, devtools, sweep).

## Deviations

- The list was made with `npx jscpd` and `npx knip`, and with throwaway scripts. No dependency was added.
- The first jscpd run skipped files over 1000 lines. A second run had no limit.
- Parts of `analyze.ts`, `vite.ts`, `boot.ts`, `navigate.ts`, `store.ts`, `forms.ts` and `runtime/client` were not read line by line.

## Stubs left

- None.

## Gotchas

- An unused `export` in knip is 0 lines when the file uses the symbol.
- Copies that look identical often differ in one condition, such as the functions that `isThenable` accepts. Compare the conditions before a merge.
- A `.brm.ts` helper that writes a prop needs `get`/`set` closures, so some UI copies cost almost what they save.
- The story brief says e2e runs `cli.ts`. No e2e suite or test that runs it was found.
- `style-files-postcss.test.ts` failed once under load in a coverage run and passed on the rerun.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate coverage --maxWorkers=3`: 234 files, 4552 passed, 5 expected fail, 241 s. 92.4% of lines.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- e2e was not run: no source file changed.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low: one config line and documents.
