# Outcome: portal-cleanup-order

## Built

Cleanups run children first, siblings in markup order, also through `#portal`.

- `packages/brumate/src/runtime/client/scopes.ts`: `destroyNodes` is the one destroy path, and `destroy(scope)` calls it. It collects every scope that leaves: those in the closing range, those in portals, and all that these own or hold. Each gets the place of its last marker, and so do its holders (`t ?? p ?? o`). One sort orders them, and each runs after the scopes that it holds. `destroy` keeps the scopes around its own (`p ?? o`), and does nothing for a scope that already left. The rank special case, the one-level rule on held scopes, `destroyRange` and `takeInserted` are gone.
- `packages/brumate/src/codegen/markup.ts`: a `#portal` writes `<!--q<kind>:<scope>-->` where it is written, on the server and in the browser. `destroyNodes` reads the content of the portal at that comment, so its scopes take that place.
- `packages/brumate/src/codegen/template.ts`: the clone module keeps that comment in its template.
- `packages/brumate/src/runtime/client/page.ts`: a cloned portal without a target is indexed and listened to, so its components run their `$client` callbacks.
- `packages/brumate/src/runtime/client/lists.ts` and `blocks.ts`: each spacer of a windowed list is registered in `parkedRows`. A close reads the rows out of view there, in the order of the list, by the keys that the last draw computed. No key runs at the close.
- `packages/brumate/src/runtime/navigate.ts`: a page that navigation moves to other IDs moves the ID in its `q` comments.
- `packages/brumate/test/property/scope-lifetimes/portals.test.ts` and `trees.ts`: the four cases, a re-opened block, windowed rows, and a property over generated pages against an order computed from the source. The pages have components with children, a component with its own portal, values of the page, `#portal`, `#if` and `#for`.
- `packages/brumate/test/property/scope-lifetimes/moved.test.ts`: a moved page with a kept layout, and a scope that already left.
- `website/docs/effects.md`, `website/docs/page-format.md`, `.changeset/scope-cleanup-order.md`, `.changeset/portal-browser-code.md`.

## Proof

- base: cfc8dd10, `pnpm --filter brumate test property/scope-lifetimes/portals.test.ts`: 18 of 24 fail. Of the rest, 4 are the cases of a modal that moves, which guard against a regression of this node, and 2 are the pins of `portal-moves-children`.
- branch: `pnpm --filter brumate test property/scope-lifetimes` passes. Seeds 4 to 8 of 150 pages pass. With the sort removed, 5 tests of `portals.test.ts` fail.
- With `destroy` passing no scope to stay, 5 tests fail. With the old `COMMENT_IDS` and no early return, both tests of `moved.test.ts` fail. Without the registration in `lists.ts`, all 5 windowed tests fail.

Destroy step, happy-dom, temporary script, median of up to 7 runs, ms, base then branch, at 1,000, 10,000 and 20,000 scopes, on a machine with a load average of 6:

| Shape                                                 | 1,000     | 10,000    | 20,000    |
| ----------------------------------------------------- | --------- | --------- | --------- |
| Close rows that each own a component and hold a block | 2.3 / 2.6 | 64 / 68   | 162 / 161 |
| Rows that leave one by one                            | 2.1 / 1.8 | 52 / 58   | 200 / 202 |
| Scopes that an insert holds                           | 1.2 / 0.6 | 64 / 6.4  | 423 / 12  |
| One scope that owns all                               | 3.9 / 1.3 | 173 / 6.2 | 635 / 14  |

`todos`, JS before `load`, gzip: 15,347 B on the base, 15,394 B on the branch (+47 B).

## Deviations

- Outside the owned paths: `markup.ts`, `template.ts` and `navigate.ts` (the portal comment, a page format change), `page.ts` (portal code that did not run), `lists.ts` and `blocks.ts` (windowed rows), two render snapshots, `page-format.md`.

## Stubs left

- None.

## Gotchas

- A body that `#loading` or the root hold has not shown yet has no cleanups, since effects and `$client` callbacks run after the insert. Nothing to order.
- Hiding a body (`#offscreen`, `#loading (memo)` that loads again) runs cleanups in the order of the `scopes` map, not by this rule. It is not a close. Unchanged.
- A portal whose target is inside the block that closes takes the later of its two places.
- A component rendered by a `#template` of another component is held by its owner, not by the component where the template is inserted. Unchanged.

- Not fixed, in the node `portal-moves-children`, each of the first two pinned with `it.fails` in `portals.test.ts`:
  - In a block that the browser opened, a move of a portal that shows `children` renders them with the values from when the block opened, until the next change.
  - A `#portal` written in the children of a component with a portal of its own is added again on each move. Closing the block removes all copies.
  - From reading the code, not tested: a partial navigation adds the content of the route slot only, so a server-rendered `#portal` without a target would not arrive.
- A windowed list keeps one parked row per key, before this node too. When keys repeat, its parked rows can close out of order.

## Proposed learnings

- A new comment that names a scope goes into `COMMENT_IDS` of `navigate.ts` | a moved page keeps old IDs otherwise | packages/brumate/src | yes, moved.test.ts
- Markup that shows elsewhere needs a marker where it is written | the client orders cleanups from the DOM | packages/brumate/src/codegen | yes, the portals property test

## Verification

On a machine shared with other agents:

- `pnpm --filter brumate test`: 209 files, 4353 pass, 4 expected fail, 2 skipped. It includes the navigation, routes and resume tests.
- `@brumate/ui`, three shards: 87 files, 886 pass, 1 expected fail.
- `pnpm lint` (warnings only), `pnpm format:check`, `pnpm typecheck` and `check:samples` (72 samples) pass.
- `pnpm e2e`: todos 10 and tracker 21 pass in the first run. In that run the machine slept, and 1 ui and 2 website checks timed out. A second run of `ui,website` under `caffeinate -i` passes: ui 62, website 81. After the second review, the brumate suite, lint, format:check, typecheck and e2e `ui` (62) ran again. The ui package suite did not.

## Size

- Estimated M, actual M.
- Risk estimated high, measured high. The destroy path of every scope changed, and the page format has a new comment.
