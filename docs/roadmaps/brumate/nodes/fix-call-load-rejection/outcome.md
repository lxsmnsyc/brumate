# Outcome: fix-call-load-rejection

## Built

- `call` in `packages/brumate/src/runtime/client/references.ts` and `handle` in `handlers.ts` mark `loaded` as handled with `loaded.catch(() => {})`. The caller of `call` still gets the rejection; `handle` still sends the error to `fail`.
- Two tests in `packages/brumate/test/call-now.test.ts`.
- Patch changeset `.changeset/call-load-rejection.md`.

## Proof

- base: dc613c25, `npx vitest run test/call-now.test.ts` in `packages/brumate`: both new tests fail with `expected [ Error: chunk failed ] to deeply equal []`.
- branch: same command, 4 of 4 pass.

## Deviations

- The `it.fails` pin and the `PromiseRejectionHandledWarning` check live on `feat/invariants` and move to the orchestrator, as the brief says.
- The brief named `handlers.ts` as "check the shape". It has the same bug, so it is fixed and tested.

## Stubs left

- None.

## Gotchas

- `handle` resolves when a handler fails to load (the error goes to `fail`), so only `call` rejects.

## Proposed learnings

- A promise built early and read later in a chain needs its own `.catch(() => {})` | the browser reports it as unhandled until the chain reads it | packages/brumate/src/runtime/client | no

## Verification

- `pnpm --filter brumate test`: 131 files, 3987 passed, 1 expected fail.
- `npx oxlint`, `rtk npx oxfmt --check` on changed files: clean. `pnpm typecheck`: pass.
- `pnpm bench --only brumate --scenario todos`: JS before `load` 14.8 kB gzip on base and branch (no change).

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
