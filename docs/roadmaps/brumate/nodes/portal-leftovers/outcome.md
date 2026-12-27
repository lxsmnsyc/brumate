# Outcome: portal-leftovers

## Rule

A body belongs to the one place that rendered it. A place is a comment in the markup. When a block removes the comment, the content of its body goes and its cleanups run, also when the scope that writes the portal stays.

- Without a target the comment is `<!--q<body>-->`.
- With a target the client makes the body later. The comment is `<!--q<kind>:<writer>-->`, and the client maps the comment to the body (`portalBodies`). A removed comment is marked, so a `template` that runs later renders nothing.

Markup that is out of the document but not removed, such as a parked row of a windowed list, keeps its places.

The writing scope stays for content in children and in a `#template`: a block inserts it, and the parent writes it. Solid 1.9.5 gives the same result: the owner of a `Portal` in children is the scope that renders them, so the portal is disposed with that scope.

## Built

- Cases 1 and 6: `destroyNodes` (`runtime/client/scopes.ts`) removes the body of each `q` comment that it removes, at its place in the order. It reads no other part of the page.
- Case 3: a `#head` in children or in a `#template` writes a `q` comment too (`codegen/markup.ts`). Other `#head` blocks write none.
- Case 6, clicks that come together: the place is marked, and `portalTo` renders nothing for it. `handle` (`runtime/client/handlers.ts`) records the element whose handler runs, which gives `portalTo` the comment.
- A new target renders the places that stay, so children that are not shown render nothing there (`runtime/client/inserts.ts`).
- Case 2: navigation removes the content of the dropped routes wherever it is, not only at the end of the body (`runtime/client-routes.ts`).
- Case 4, a separate cause: a `#template` that a handler or an effect renders passed no export of its children. The code now reads the export from the loaded module (`codegen/client.ts`, `loadedFunction` in `runtime/client.ts`).
- Case 5: not reproduced. `portal-moves-children` fixed it. `navigated-fallback-portal.test.ts` keeps it.
- The new paths are behind the build flag `portals` (`features.ts`), which the facts of each component set.
- Tests: `scope-lifetimes/leftovers.test.ts`, a route portal into a layout target in `navigated-portals.test.ts`, cases in `portals.test.ts`, and `feature-flags.test.ts`. `trees.ts` has new shapes: a `host` that inserts its children in a block, one with a portal between two components, and a `head`.
- `test/property/block-machines/harness.ts` puts the `head` of the server render in the document.
- `website/docs/page-format.md` and `.changeset/portal-leftovers.md` (patch).

## Proof

- base: 6b86300a. See log.md.
- branch: the tests pass. `portals.test.ts -t "any page"` passes with seeds 4 to 8 of 150 pages.

## Deviations

- Outside `owns`: `packages/brumate/src/runtime/client.ts` exports `loadedFunction`, for case 4.

## Stubs left

- None.

## Gotchas

- `!element.isConnected` does not mean that markup left. A windowed list parks rows out of the document and brings them back.
- The test page of a navigation needs `<html>`, as happy-dom drops top-level comments without it.

## Proposed learnings

- Content that code puts outside its place needs a `q` comment at the place | the writer can outlive it | packages/brumate/src/codegen | yes, the portals property test

## Verification

With `--maxWorkers=2`, on a machine shared with other agents:

- `packages/brumate`: 237 files, 4603 pass, 5 expected fail. Two render snapshots changed: the `q` comment of a `#portal` without a target names the body, and the body's scope is made before the comment.
- `packages/ui`: 89 files, 940 pass, 1 expected fail.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `check:samples` (72 samples) pass.
- `pnpm e2e --only ui,todos,tracker,website`: ui 62, todos 10, tracker 21, website 81 pass.
- Chrome, production build of `examples/todos` with a temporary route, not committed: the rows of a windowed list whose `idle` callbacks were held run them after a scroll away and back, and a host with a portal between two components runs their cleanups in markup order.
- A temporary `@brumate/ui` test, not committed: a modal and a popover leave no layer, `inert` or scroll lock when the block around the trigger goes. Focus is on the body, as the trigger is gone.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured medium: the destroy path of scopes and the marker of a portal changed.

## Limits

- A `#portal (target)` in children that only the fallback of a `#loading` block shows stays in its target after the body shows. It goes when the block around it goes. The code in `client/waits.ts` that clears a fallback does not read the `q` comments, and neither does the swap script of a stream. Same on the base. A portal without a target, or one that the component itself writes, goes.
- Case 2 covers the content of the routes that navigation drops. A `#portal` whose target is in a shadow root is not found by the walk of the document.

## Other findings

- Children that end in a block, such as `<Host>#portal { {count} }</Host>`, pass no export, so a later insert shows the values of the first render. `checkExports` and `emitChildrenRenders` take the end of `node.children.at(-1)`, which for a block ends before its body. Same on the base. `trees.ts` ends the children of a `host` with an element because of this.

## Bytes

- `todos`, `pnpm bench --only brumate --scenario todos`, JS before `load`: 15,544 B gzip on 6b86300a, 15,468 B on the branch (-76 B). `todos` has no portal, so the `portals` flag drops the code.
- Page state: no change. HTML: one comment for each `#head` in children or in a `#template`.
