# Outcome: property-harness

## Built

- `fast-check` 4.11.0 (exact pin, latest on npm) in `devDependencies` of `packages/brumate`; `pnpm-lock.yaml` updated. No `minimumReleaseAge` rule blocked it. `vitest.config.ts` needed no change.
- `packages/brumate/test/property/support/`:
  - `run.ts`: `assertProperty(arbitrary, predicate, { runs?, seed? })`. Reads `FC_RUNS` (default 100) and `FC_SEED` (default 20261209). The predicate may be async. A failure throws with the seed, the rerun hint, the shrunk case and the error of the shrunk case.
  - `source.ts`: `arbitraryComponent()` (a `ComponentSpec`), `printComponent(spec)`, `arbitrarySource()` and `propValues(spec)`. Specs hold props, `$signal` numbers, number lists, derived `const` values, one `$effect` and markup with text, `#if`/`#else` and `#for`. Every declared name is read in markup and the effect reads a state, so sources compile without warnings.
  - `page.ts`: `compileSource(source)` (throws on error or warning) and `loadPage(source, props)` (compile, write modules under `test/.output/property`, server render, put HTML and state records in happy-dom, start the loader). Returns `{ compiled, html, state, stop }`. The test file needs `// @vitest-environment happy-dom`.
  - `support.test.ts`: 100 generated sources compile clean; a failure reports seed and shrunk case; a page resumes and handles a click.

## Deviations

- None. `resume.test.ts` and `client-order.test.ts` are untouched.

## Stubs left

- None.

## Gotchas

- Generated names are fixed lists (`a`-`d`, `m n o`, `xs ys`, props `p q`); children that extend the generator should keep them unique per component.
- An `$effect` that reads only props or constants warns "never runs". Keep one state read in effects.
- `loadPage` calls `vi.resetModules()` and imports the loader fresh each time; call `stop()` in `afterEach`.
- The generated effect pushes to `globalThis.propertyLog`; tests that read it must delete it between runs.
- Root `pnpm typecheck` was SIGKILLed in the worktree (memory, all packages in parallel); `pnpm --filter brumate typecheck` passes after `pnpm build`.

## Proposed learnings

- Property tests import helpers only from `test/property/support/` | one place keeps seed and run settings the same | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/support`: 3 passed (also with `FC_RUNS=500 FC_SEED=3`).
- `pnpm --filter brumate typecheck` pass; `oxlint` 0 errors; `oxfmt --check` pass; `pnpm install --frozen-lockfile` pass; `pnpm build` pass.
- `pnpm lint` script prints "ESLint output (JSON parse failed)" in the worktree; direct `pnpm exec oxlint` has 0 errors.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
