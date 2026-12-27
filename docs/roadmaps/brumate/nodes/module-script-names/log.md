# Log: module-script-names

- base 6b86300a: `pnpm exec vitest run test/modules.test.ts` with the new tests and the old `modules.ts`: 24 of the first tests fail. `typedup2` cases: BRM060 and `Identifier Color has already been declared`.
- The orchestrator added `import type` for type imports while the node was in work.
- base 6b86300a, scratch copy of examples/ui with `verbatimModuleSyntax: true`, `@brumate/ui` sources of origin/feat/simplify without its tsconfig: the server build fails with 7 MISSING_EXPORT errors (ColorSchemeChoice, CheckedErrors, LocalChanges, Intent, FormValue among them). With the fix it builds.
- After review of 89d737fa: fixed `importSource`, namespaces, body declarations, class names, render shadowing, and `shared-module.ts` (`SegmentType`). The first scratch build had `@brumate/ui` under `node_modules`, where the tsconfig option does not reach, so it did not prove the ui parts.
