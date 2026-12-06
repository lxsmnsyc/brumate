# Outcome: docs-audit-fixes

## Built

1. `renderErrorsPage` (`packages/brumate/src/error-catalog.ts`) starts the page with `---`, `type: reference`, `---`. `website/docs/errors.md` is regenerated with `UPDATE_SKILL=1`.
2. The stale comments are fixed. `runtime/loader.ts` (the doc of `start`) says the loader loads `brumate/client` at start and the component's module on the first event. `runtime/server.ts` (the `hints` option) says "the core that the loader loads at start".
3. A server build that finds no `.brumate/hints.json` warns once, "No .brumate/hints.json in <dir>, so the pages of this server load no client code. Build the client first". The warning is a function (`warnWithoutHints` in `vite.ts`), called from `buildStart` of a `build.ssr` build (as before) and from the load of `virtual:brumate/client-bundles`, which every server module that renders imports. The second call is the new one: a server built as a Vite environment (`consumer: 'server'`, no `build.ssr`) was silent. A flag, reset in `buildStart`, keeps it to one message for each build. `reference-server.md` and `deploying.md` say it.
4. See the export split below. `reference-plugin.md` has a table for the public ones and says the rest are internal and can change.
5. The `next` entry of `docs/decisions.md` now describes `release/<major>.<minor>` branches: `next` was the branch until 0.7.0, then `release/0.8`, `release/0.9`, `release/0.10`. The rest of the policy (hotfixes from `main`, merging `main` back, no prereleases) stays.
6. Changeset `.changeset/hints-warning.md`: patch for `brumate`.

### Judgment calls

- The brief says "unless a `bundles` option is given". There is no plugin option named `bundles`: it is an option of `render()`, which a build cannot see. The warning has no such exemption. A server that passes `bundles` to every `render()` call still gets the warning at build time; it can ignore it.
- The brief's line numbers for `clientHints` were stale; the missing-file case is in `clientHints()` and the warning belongs where the server build uses it, so it is a separate function that both build paths call.
- The repo has no `@internal` convention and no `stripInternal` in any tsconfig or tsdown config. The tag is documentation only: `dist/index.d.ts` still has every export (checked after a build).

## The export split of `packages/brumate/src/index.ts`

No export was removed or renamed. `docs_check.py website/docs --exports packages/brumate/src/index.ts --reference website/docs` went from 44 warnings to 8, which are the 8 internal types, named in the page's sentence about internals. The script does not read `@internal`.

Consumers in the repo (imports from `'brumate'`, found with a multi-line search of tracked files): `parse`, `toTypeScript`, `BrumateError` (`packages/language-core`); `BrumateError`, `CompileError`, `compile`, `findError`, `Diagnostic` (`packages/language-server`); `compile`, `analyzeProjectDefers`, `CompileError` (`packages/ui` tests); `parse`, `Script` (`website/plugins/props-table.ts`); `compile`, `inspect` (`website/plugins/showcase.ts`); `analyzeProject`, `compile` (`website/scripts/check-samples.ts`); `analyzeProject`, `compile`, `generateShared`, `transformModuleSignals`, `CompileResult` (`website/src/live/run.ts`). No other package, example, e2e or benchmark imports from `brumate` by name.

Reference (documented in `reference-plugin.md`, "Compiler API"). The consumer, where one exists in the repo, is in brackets:

- `CompileOptions`, `CompileResult` (with `SourceMap` in `maps`): the types of `compile` [language-server, website, ui tests].
- `ReactiveModule`, `ResolveModule`: the `resolveModule` option and the module type.
- `ParseOptions`: `parse` [language-core, props-table].
- `InspectOptions`, `InspectReport`, `InspectEntry`, `formatReport`: `inspect` [showcase].
- `CheckOutput`, `CheckMapping`: the result of `toTypeScript` [language-core].
- `Location`, `getLocation`: the `location` of `BrumateError` [language-core, language-server].
- `findError`, `errorLink`, `ErrorEntry`: error entries and links [language-server uses `findError`].
- `ProjectProps`, `Resolve`, `resolveRelative`: arguments and results of the `analyzeProject` functions [website].
- `generateShared`, `transformModuleSignals`: shared modules of reactive logic [website/src/live/run.ts, the playground].

Already documented before: `compile`, `CompileError`, `inspect`, `report`, `analyzeProject`, `analyzeProjectProps`, `analyzeProjectDefers`, `BrowserDefer`, `toTypeScript`, `parse`, `BrumateError`.

Internal, tagged `@internal` in the doc comment of the declaration (no consumer outside `packages/brumate/src`, tests and the compiler itself): `analyze` (`analyze.ts`); `buildGraph`, `Edge`, `GraphNode`, `GraphOptions` (`graph.ts`); `printAST`, `printGraph`, `printModel` (`print.ts`); `createPlan`, `getComponentName`, `Plan`, `ScopePlan`, `AnchorTarget` (`plan.ts`); `generateClient`, `generateRender`, `generateServer` (`generate.ts`); `isWithin` (`model.ts`); `summarize`, `ComponentUsage` (`project.ts`); `sharedSites`, `SHARED_QUERY`, `SharedSite` (`shared-module.ts`). `SHARED_QUERY` is imported by `vite.ts` from its own file, not through the index. Exports of `export type *` from `ast.ts` and `model.ts` were not flagged and are untouched.

A tool outside this repo may still call the internal ones. They stay exported, so nothing breaks; the page says they can change.

## The test and its failure on base

`test/vite.test.ts`, "a server build without the hints of a client build": builds a page and a `render()` server as a Vite environment (`createBuilder`, `consumer: 'server'`, no `build.ssr`) with no client build, and expects one warning with "Build the client first" and "load no client code". On base (`vite.ts` from the commit before the fix) it fails: `expected [] to have a length of 1 but got +0`. With the fix it passes.

## Checks

- `docs_check.py website/docs`: 41 pages, 0 errors, 0 warnings.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `npx vitest run test/check-command.test.ts test/skill.test.ts test/vite.test.ts` (brumate): 167 passed.
- `npx oxlint` (0 errors, warnings only, all in files this node did not touch; `pnpm lint` printed an RTK wrapper message, so oxlint was run directly), `pnpm format:check`, `pnpm typecheck`: pass.
- Root `pnpm test`: the first run had 14 failures in 5 files of the brumate package (`resume.test.ts` among them, load flakes; the log was cut, so the other files are not named). A second run of the whole brumate suite alone: 130 files, 3846 tests, all pass. The other packages (`pnpm -r --filter '!brumate' test`): language-server, vscode, tsc, hackernews, nitro pass; the first lines of that run only were read.
