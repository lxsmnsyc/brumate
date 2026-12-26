# Log: portal-cleanup-order

- Base cfc8dd10. `pnpm --filter brumate test property/scope-lifetimes/portals.test.ts` with `scopes.ts` and `markup.ts` of the base: 14 of 14 fail (the four brief cases for server-rendered and browser-opened blocks, a re-opened block, the property test, the windowed rows).
- On the base, a component in a `#portal` without a target that the browser renders never runs its `$client` callbacks. The clone of the portal is inserted from `afterInsert`, after the markup around it took the clone note, so no `b-client` template of it starts. `$effect` runs there after a change, as it does everywhere, and never at mount. Fixed in `page.ts`, since the browser-opened cases cannot be observed without it.
- The DOM of a server-rendered page holds nothing at the place of a portal without a target, so the order needs a comment there.
- `<!--q<scope>:<kind>-->` broke two things: the clone module fell back to HTML, and `compiler-stages/modules-agree.test.ts` read `<scope>:<number>` as an anchor. The comment is `<!--q<kind>:<scope>-->`, and `template.ts` accepts the prefix.
- Review of ad3801fa. B1: `destroy` passed no scope to stay, so a portal that moved destroyed the component whose markup it showed. B2: `navigate.ts` did not move the ID in a `q` comment, so a moved page closed the footer of the layout. Each has a test that fails with its fix removed.
- Windowed rows out of view: each spacer is registered with a function that reads the parked rows of its side from the keys. Only a close calls it.
- Second review, F1: the close ran the key of the list again over the array of the last draw, which the closing handler can have changed. It now reads the keys that the draw computed. With `HAS_WINDOWS` off, the loop over parked rows is gone from the bundle.
