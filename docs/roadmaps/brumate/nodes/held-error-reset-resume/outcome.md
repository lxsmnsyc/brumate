# Outcome: held-error-reset-resume

## Built

- `packages/brumate/src/codegen/markup.ts`: `awaitHeld` records the memo in `held`; `emitSlots` sends `$$b.stateValue($$p_<name>)` for it. A memo that the server waited for and that failed is in the state as a `MemoError` (a safe error in production, the whole error in development, as before for other held memos), so `reset` in the resumed page throws it again into the `#catch`.
- Test `resume.test.ts` (`shows the #catch again on reset when a memo that the server held still fails`), fixture `test/render/heldReset.brm`.
- Patch changeset `.changeset/held-error-reset-resume.md`.

## Proof

- base: d296efbb, `pnpm --filter brumate test resume.test.ts -t "server held still fails"`, fails: no `.caught` after `reset`.
- branch: same command passes. `pnpm --filter brumate test` passes (one earlier run had one failure that did not repeat; two later full runs passed).

## Deviations

- None. The client runtime did not change, so no todos size run.

## Gotchas

- Snapshots in `test/__snapshots__/render/` (counter, doubler, memos, search, todos, uses-counter) change on one line each: `$$ctx.slots(...)` writes `$$b.stateValue($$p_x)` in place of `x` for every memo that the markup reads and the server waits for. For a memo that is ready the value is the same, so the page state does not change. A narrower choice (only memos that can throw) needs the held analysis of `patch.ts`; not done.

## Proposed learnings

- A variable that a `catch {}` leaves empty must not be sent in the state | the browser then has no value or error | packages/brumate/src/codegen | no

## Verification

- `pnpm --filter brumate test`: pass. `npx oxlint`, `npx oxfmt --check` on changed files: no new findings. `pnpm typecheck`: pass.

## Size

- Estimated M, actual S. The cause was one slot emit. Risk estimated medium, measured low.
