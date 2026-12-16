# Outcome: fix-spread-props-server-keys

## Built

- A spread onto a component that changes in the browser records the names it wrote on the server. The compiler wraps such a spread in `$$ctx.spreadNames(scope, anchor, value, after)` (`codegen/markup.ts`, `props`); the server stores the names in the new field `y` of the scope record, by anchor (`runtime/server.ts`, `shared.ts`). The client copies `y` to the scope (`client/resume.ts`, `client/state.ts`), and `spreadProps` (`client/props.ts`) takes it as the names of the previous spread on its first update.
- A tag that names a component (`<{Tag} {...x} />`) does the same: each live spread part in `dynamicProps` is wrapped, with the own props excluded, because its update passes only the spread. A tag that resolves to an element records nothing (`spreadNames` takes the tag).
- The update of a spread onto a component now merges every spread of the component in order (`codegen/client.ts`), so a name that another spread still has stays, with that spread's value. The props between spreads join the merge too, so a later spread wins over them and a prop comes back when the later spread drops its name, as on the server. Before, the update wrote one spread alone and set the name to undefined.
- Only names that the later props do not override and that do not start with `b-` are sent, as in `spreadProps`.
- `SCOPE_IDS.fields.y` is `none` (`shared.ts`); `website/docs/page-format.md` describes `y`.
- Patch changeset `.changeset/spread-props-server-keys.md`.

## Proof

- base: b5f8fd50, `pnpm vitest run test/resume.test.ts -t "drops a name that the server spread"` in `packages/brumate`: fails, `a` stays 0 after the spread drops it.
- branch: same command passes; `pnpm --filter brumate test` passes (3928 passed, 1 expected fail).

## Deviations

- The acceptance item that turns the `it.fails` pin into a plain `it` is not done here (moved to the orchestrator by the brief).

## Gotchas

- Only a spread that the compiler marks as live (a client site) sends names. A static spread has no update, so it needs none.
- A merged update falls back to the single spread, with the props after it as `after`, when another spread or a prop before the last spread has no code in the browser.
- A handler (`on...`) or a computed prop before a later spread is not part of the merged update; a later spread that drops its name does not bring it back. Documented in `website/docs/components.md`.
- Only a live spread sends names. A later spread that never changes in the browser removes the names it provides from `y` (`spreadFixed`), so a name that it wins stays, and its own names never reach the page state.
- A dynamic tag whose tag changes (a live `#key` retag) sends no names: it renders again.
- Two live spreads on one component share an anchor; the server stores the union, as the client keeps one set per anchor.
- A scope record with `y` is not packed (like `r`), so its page state is an unpacked object. Cost is limited to components with a live spread.

## Verification

- `pnpm --filter brumate test`: 131 files, 3934 passed, 1 expected fail. New tests (spread server-rendered, dynamic tag, two spreads) fail on b5f8fd50 and pass on the branch.
- `npx oxlint` (changed files): no errors; `npx oxfmt --check`: clean; `pnpm --filter brumate typecheck`: clean.
- `pnpm bench --only brumate --scenario todos`: JS before load 35.8 kB raw / 14.8 kB gzip on base and branch; client JS emitted in dist 33.6 kB to 33.7 kB gzip (about +0.1 kB, within 0.3 kB). todos has no component spread, so its page state is unchanged.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
