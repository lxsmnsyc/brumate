# Log

- Base 7044532c (`batch/brumate-release-0.11`).
- Cases 1 and 2: the `it.fails` pins of `test/property/scope-lifetimes/portals.test.ts` show both.
- Case 3: `npx vitest run test/property/scope-lifetimes/navigated-portals.test.ts` on unchanged `navigate.ts` fails 2 of 2. The route's two portals do not arrive.
- Case 1: the client closure reads the values of its render; later inserts call `nN`.
- Case 2: `destroyNodes` also scans portals whose `t` leaves.
- Case 3: `navigate.ts` and `client-routes.ts`. `appendPortals` matched any `P` comment; now `^P[\d.]+$`.
- Review: slots for called templates changed the page state. Removed; `checkExports` in `plan.ts` decides which children pass their export.
- Review: a template called inside a function was not followed. The rule is now flat: imports, module names and slots only.
