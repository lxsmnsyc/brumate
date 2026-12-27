# Outcome: module-script-names

## Built

- `expandModules` in `packages/brumate/src/modules.ts` takes the names of `<script module>` as well as those of the instance script, types included. A helper that reads one gets an alias such as `useColor_Color`. A compile-time function that `<script module>` imports is reused.
- The copied imports keep the kind: `import type` for a name that the `.brm.ts` module imports with `import type` or `{ type A }`, or declares only as an interface or a type alias. One import that two functions of a round share is a value import if one of them reads the value.
- `packages/brumate/src/shared-module.ts` leaves types out of the imports of a shared module, and reads an enum of a function body from the call.
- `importSource` in `packages/brumate/src/macros.ts` keeps `import type … from 'brumate/signals'` as it is.
- A class, a type, an interface and an enum in the body of a module function get new names. A class name is renamed once. An enum member name is not renamed, and an initializer that reads a member by its bare name keeps it.
- A namespace with values is imported as a value, also when an interface shares its name. An ambient namespace and a namespace of types are not imported: code reads them in types only, which the build removes, with or without `verbatimModuleSyntax`.
- `packages/brumate/src/codegen/render.ts` does not import a name of `<script module>` that the instance script declares again.
- Changeset `.changeset/module-script-names.md` (patch).

## Proof

- base: 6b86300a, `pnpm --filter brumate test modules` with the new tests: they fail with BRM060, duplicate declarations or a missing `import type`. A scratch copy of examples/ui with `verbatimModuleSyntax: true` fails to build with 7 MISSING_EXPORT errors.
- branch: the tests pass. Every one of the 122 `.brm` parts of `@brumate/ui` builds its server, client and render module with `verbatimModuleSyntax: true` against the built `brumate` dist, with the ui sources of this branch and of origin/feat/simplify. The scratch app links the ui sources from outside `node_modules` and sets `ssr.noExternal`. Without both, the build passes with the bug in place.

## Deviations

- Added while the node was in work, on the orchestrator's request: `import type` for type imports, and the review findings (body declarations, namespaces, render shadowing). The brief does not require them.
- Edited outside `owns`: `macros.ts`, `shared-module.ts`, `codegen/render.ts`.

## Stubs left

- None.

## Gotchas

- Calls that a module function makes are expanded in a later round. Such a round does not reuse an import of an earlier one, so one export can be imported twice under two names.
- A test under `packages/brumate` compiles with the package tsconfig, which sets `verbatimModuleSyntax`.
- A tsconfig option does not reach files under `node_modules`, and an SSR build does not check the exports of an external package.

## Proposed learnings

- Code that the compiler copies into a component keeps `import type` | a build with `verbatimModuleSyntax` keeps every other import | packages/brumate/src | yes

## Verification

- Full brumate suite, `pnpm build`, `pnpm typecheck`, oxlint, `oxfmt --check`, `pnpm --filter website check:samples`.

## Size

- Estimated S, actual S.
- Risk estimated low, measured medium-low. The changes to the shared module and the imports of the render module reach past the brief, and tests and builds of every `@brumate/ui` part cover them. The built pages were not run in a browser.
