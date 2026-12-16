# Log

- 2026-12-16 Proof on base 304bf708 (release/0.10.1): `cd packages/brumate && npx vitest run test/resume.test.ts -t "does not keep the owner"`. Fails at `expect(next.o).toBeUndefined()`: the owner of the next scope is the parent of the component that threw.
- After the fix the same command passes.
- Todos gzip (`pnpm bench --only brumate --scenario todos`): base 14.8 kB before load, 34.9 kB emitted; with the fix 14.8 kB and 34.9 kB.
