# Outcome: set-owner-on-throw

## Built

- `component` and `componentNodes` in `packages/brumate/src/runtime/client/components.ts` call the child through `renderChild`. If the child throws, `renderChild` clears the pending owner and rethrows. A child that returns leaves the owner as before, so a module-less scope still passes it to the next component (SCP-15).
- `setOwner` in `scopes.ts` accepts `undefined` to clear the owner.
- Test: `does not keep the owner of a component that threw before it made its scope` in `packages/brumate/test/resume.test.ts`.
- Patch changeset `.changeset/set-owner-on-throw.md`.

## Proof

- base: 304bf708, `npx vitest run test/resume.test.ts -t "does not keep the owner"` fails at `expect(next.o).toBeUndefined()`.
- branch: same command passes.

## Deviations

- The brief owns only `components.ts`. The fix also widens the type of `setOwner` in `scopes.ts` (one line), to clear the owner without a new export.

## Stubs left

- None.

## Gotchas

- The owner is cleared only when the child throws. Clearing it after every child would break SCP-15.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 131 files, 3994 passed, 1 expected fail. One earlier run of `resume.test.ts` had 2 ECONNREFUSED failures on port 3000 under load; reruns pass.
- `npx oxlint` on the changed source (one existing warning at `scopes.ts:114`), `npx oxfmt --check`, `pnpm typecheck`: pass.
- Todos gzip, `pnpm bench --only brumate --scenario todos`: base 14.8 kB before load and 34.9 kB emitted; branch 14.8 kB and 34.9 kB (no change at 0.1 kB).

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
