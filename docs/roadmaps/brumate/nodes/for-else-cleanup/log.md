# Log: for-else-cleanup

- base 1e32fcea: `pnpm --filter brumate test property/scope-lifetimes/fallbacks.test.ts`, 29 of 36 fail.
- A list in the `#else` gave its items to the outer list as rows. Fixed in the same walk of `list`.
- `$client` callbacks ran for a component that had left, such as the fallback of `#client ('load')`. Fixed in `effect` and `asyncEffect`.
- A `#loading` body that the stream swaps in destroys no scope of the fallback. Pinned with `it.fails`.
