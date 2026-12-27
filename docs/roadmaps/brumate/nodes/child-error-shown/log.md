# Log: child-error-shown

- base 6b86300a: `pnpm exec vitest run test/project-error.test.ts` in packages/brumate: 6 of 7 fail with `Cannot read properties of undefined (reading 'has')`. The analysis error case passes, since a diagnostic does not leave the file out.
- Fixed the lookup in `analyzeProjectDefers`: 7 of 7 pass.
