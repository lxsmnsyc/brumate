# Outcome: navigation-layout-context

## Built

- A slot comment names the scope that holds the slot: `<!--R<layout>:<name>:<route>:<key>:<holder>-->`, written by `route-render.ts` with `Context.slotHolder`. The field is left out when no component holds the slot.
- `navigate.ts` adds the holder pair to `b-alias`, and writes the kept layout and holder IDs into the comment of each replaced slot. Before, the second navigation aliased to IDs that were not live.
- A store of a kept context that a new record holds is replaced by the live store (`takeStores` in `client-routes.ts`, through the new `hooks.stores` in the core).
- `client-routes.ts` pairs the scopes above each alias by walking the new records and the live scopes together. It keeps the pairs for later records (streamed bodies), renames scope IDs in records and in `b-on`, and removes the head markers of copies of kept scopes.
- Tests: `packages/brumate/test/navigate-contexts.test.ts` (33 cases, real server render and loader in happy-dom). E2E step `e2e/suites/ui/navigation.mjs` with the new pages `examples/ui/src/routes/theme.brm` and `about.brm`, which `index.brm` links.
- The bug is first in brumate 0.2.0 (`5eabd625`, by git history; 0.2.0 was not run).

## Proof

- base: `e8425de4`, `pnpm --filter brumate test navigate-contexts`: 13 failed. `pnpm e2e --only ui`: the navigation step fails, "the route did not read the choice of the layout".
- branch: 30 passed. `pnpm e2e --only ui`: passed.

## Deviations

- Edits outside the owned paths: `route-render.ts` and `server.ts` (the holder), two pages and a page nav in `examples/ui`, the generated `brumate-routes.d.ts`, and `client/state.ts` (`hooks.stores`).
- `navigate.test.ts`: two expectations of the slot comment now name the kept layout ID.
- The test of back and forward dispatches `popstate` in happy-dom. The e2e step uses Chrome's back.

## Stubs left

- None.

## Gotchas

- A store that a new record holds from a kept context is the live one when it is of `$toStore` (found by scope and site, in every container) or is of `store()` or `bridge()` under a key of the context value.
- What stays: a store of `store()` or `bridge()` in an array, a `Map` or a `Set` is a copy after a navigation, since a position is not a name. The development build warns once.
- A layout that shows one slot several times has the whole page replaced on a navigation, so its layouts start over (`plan` in `navigate.ts`). Before, every new route landed in the first place, also on the base.
- A store of `$toStore` is the signal it was made of. A route that picks one from an array by its data picks on the data of the new render. When that differs from the data the kept layout holds, the picked store is of another item.
- Other findings: a frozen context value that holds a store threw `Cannot assign to read only property` in `client/handlers.ts` `callable` on a full load. Fixed here, with a test.
- The stores of the copies are not linked, so the development warning "A store of the page state has no scope N to belong to" no longer appears on navigation.
- Another bug, not fixed: a layout that hides its `{children}` with `#if` and shows it again, or moves it to another branch, loses the route, also after a full load (Chrome, production build, also with `fix/children-end-block`). The state holds `{}` for the slot, because `route-render.ts` passes it as a `lazy` value that the browser cannot render.
- Not tested: a `#defer` block of a route that navigation brought. Its records go through the same rename.
- The `ui` e2e suite has no navigation other than the new step.

## Proposed learnings

- A scope ID in a new field of the page format needs `shiftIds` and the alias of navigation | a copy's ID is dead in the browser | packages/brumate/src/runtime | partly (`scope-ids.test.ts` covers record fields only)

## Verification

- `pnpm --filter brumate exec vitest run --maxWorkers=2`: 4650 passed, 5 expected failures, and 1 failure in `style-files-postcss.test.ts` under load, which passed alone (12 of 12).
- `pnpm build`, `pnpm typecheck`, `oxfmt --check .`, `oxlint` on the changed files, `pnpm --filter website check:samples`: pass.
- `pnpm e2e --only ui,website,kit`: 63, 81, 5 passed. An earlier run had one website failure ("a navigation with no click returns to /", an empty page error), which is not from this node: a skipped view transition rejects with an `AbortError` that nothing catches.
- `pnpm bench --only brumate --scenario todos`: JS before load 15544 bytes gzip, base 15539. Only the names of lazy chunks differ: a build of this node with no core change measured 15542.
- Navigation chunks in `examples/ui`, minified, gzip -9: `client-routes` 1312 to 2090 bytes, `navigate` 4706 to 4819 bytes. An app with no stores ships none of the store code: `client-routes` bundled alone with rolldown is 1563 bytes without stores and 2286 with them.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium. The page format has one optional field, and every navigation that keeps a layout runs the new code.
