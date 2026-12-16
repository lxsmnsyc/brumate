# Outcome: fix-attr-spread-update-order

## Built

- `packages/brumate/src/codegen/client.ts`: the update of an element with spreads is one ordered merge. A value attribute that has a spread or computed attribute after it now takes this path (new `laterSpreads`). The merge also includes the other value attributes of the element (when they have code in the browser). A value attribute that may be a promise takes part too, and `fillAttrs` writes it when it settles, so it comes back when a later spread drops its key.
- `packages/brumate/src/plan.ts`: a value attribute of an element that has a spread and changes is read in the browser (it gets a slot), so the merge has its code when the attribute never changes., so a spread update keeps a `class=(...)` and its position.
- Tests in `packages/brumate/test/resume.test.ts` with three render fixtures. Patch changeset `.changeset/attr-spread-update-order.md`.

## Proof

- base: f770e8a9, `pnpm --filter brumate test resume.test.ts -t "after an attribute|class of an attribute"`: 2 failed (`title` was `x`, not `z`; `class` never became `x y`).
- branch: same command, 2 passed.

## Deviations

- The `it.fails` pins live on `feat/invariants`; the orchestrator flips them after the merge, as the brief says.

## Gotchas

- A value attribute earlier than all spreads, or alone, keeps the old `$$b.attr` path (and the class array for earlier spreads).
- A value attribute with no code in the browser (not live, no slot) stays out of the merge. The plan now gives a slot to value attributes of elements that have a spread and a live attribute or spread, so this is rare.

## Verification

- `pnpm --filter brumate test`: all pass (131 files, one expected fail). No fixture or render snapshot changed.
- `npx oxlint` (only existing warnings), `npx oxfmt --check`, `pnpm typecheck`: pass. Website not touched.

## Size

- Client runtime not changed. `pnpm bench --only brumate --scenario todos`, alone, foreground: branch 35.8 kB / 14.8 kB JS before load, 97.4 kB / 33.6 kB emitted in dist (gzip 33.6 kB). Base f770e8a9 sources: identical numbers (35.8 kB / 14.8 kB; 97.4 kB / 33.6 kB). Delta 0.
- Estimated M, actual M. Risk estimated medium, measured medium.
