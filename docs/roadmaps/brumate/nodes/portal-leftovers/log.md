# Log: portal-leftovers

- Base 6b86300a. `pnpm --filter brumate test scope-lifetimes/leftovers.test.ts` with the first version of the file: 14 of 17 fail (cases 6, 1, 3, 4).
- Base code of `client-routes.ts`: `scope-lifetimes/navigated-portals.test.ts` with a route portal into a layout target: 2 of 2 fail (case 2).
- Case 5 does not show: `navigated-fallback-portal.test.ts` passes. The test page needs `<html>`, as happy-dom drops top-level comments without it.
- Chrome, production build of `examples/todos` with temporary routes: two clicks in one task left the content of case 6 with a check at the call of `handle`. The check moved to the run of the handler.
- Review of ee33046f: `!element.isConnected` in `handle` lost the callbacks of parked rows. Removed. Failing tests first for that, the order of cleanups, a body in two places, the build flags and the document walks.
- Design changed: each body belongs to the comment of its place. The set of places by comment data and the walk of the document are gone.
