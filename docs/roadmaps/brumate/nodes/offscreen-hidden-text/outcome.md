# Outcome: offscreen-hidden-text

## Built

- `text` in `packages/brumate/src/runtime/client/inserts.ts` keeps the new value of a hidden text node in `hiding.nodes` (the `Saved` entry) and does not write the node, as `write` does. The cause was not in `branches.ts`: a body that the browser renders from a clone keeps its text node for an insert, and `text` wrote it directly.
- Test: `#offscreen` > `keeps the top-level text of a hidden body that the browser rendered empty when a write reaches it` in `test/resume.test.ts`, with the fixture `test/render/offscreenText.brm`.
- Patch changeset `.changeset/offscreen-hidden-text.md`.

## Proof

- base: `a4f12cdc`, `pnpm vitest run test/resume.test.ts -t "top-level text of a hidden body"` fails with `expected 'Body1' to be 'Body'`.
- branch: the same command passes; the 7 `#offscreen` tests pass.

## Deviations

- The fix is in `inserts.ts`, not `branches.ts` (the brief's `owns`). No other node in this patch owns `inserts.ts` as far as the brief says.
- The orchestrator flips the `it.fails` pin on `feat/invariants` (brief, Patch 0.10.1).

## Stubs left

- None.

## Gotchas

- `writeText` (elements whose content is text) writes `textContent` of an element, which the hiding hides with `display`, so it needs no check.
- The new fixture is rendered by `render.test.ts` (new snapshot files) and by the differential test; see Verification.

## Proposed learnings

- A write of a text node in the client runtime checks `hiding.nodes` first | hidden text keeps its value for the show | packages/brumate/src/runtime/client | no

## Verification

- See the commands below.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
- todos gzip, `JS before load`: base 14.8 kB, branch 14.8 kB (`pnpm bench --only brumate --scenario todos`, both run alone; the todos page has no `#offscreen`).

Commands:

- `pnpm --filter brumate test`: 3897 passed, 2 failed under load (`resume.test.ts` timeout at line 847, `style-files-postcss.test.ts`); both pass alone (`resume.test.ts` 730 passed, `style-files-postcss.test.ts` 12 passed).
- `npx oxlint` on the changed files: no errors (warnings already in `resume.test.ts`). `npx oxfmt --check`: pass. `pnpm typecheck`: pass.
- No snapshot changed; the new fixture is not in the render test's props list.
