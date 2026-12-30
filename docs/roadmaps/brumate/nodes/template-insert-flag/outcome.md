# Outcome: template-insert-flag

## Built

Both changes are in `getFeatures` (`packages/brumate/src/features.ts`).

- `templates` is on when client code calls `$$b.templateCall(`. A `#template` with no scope has no other mark. This replaces the test for `raw` with a scope, since `templateCall` is emitted with it.
- `dynamic` also reads the server code. A component that awaits a promise renders only on the server, and its parts update the props of a dynamic tag with `$$b.attr` alone.
- `packages/brumate/test/feature-flags-templates.test.ts` resumes pages with only their own flags.
- `.changeset/template-insert-flag.md` (patch).

## Proof

- base: `53307f02`. `vitest run test/feature-flags-templates` with the base `features.ts` fails all 11 template cases. With the old `dynamic` test, the dynamic tag case fails.
- branch: 12 of 12 pass.
- Chrome, production build of a scratch app: the template page and the dynamic tag page show the right text.
- First release with the template bug: 0.10.0. 0.9.1 and earlier are right.
- First release with the dynamic tag bug: 0.5.0. 0.4.4 is right.

## Deviations

- The runtime cost is not split. With `templates` on, the core of an app with one stateless template grows by 174 B gzip (9,912 to 10,086), and all chunks by 165 B. A flag that keeps only the insert of a call grew the core by 84 B in a trial. It was left out: the component inside such a template also needs the template paths of `runtime/client/inserts.ts`, and each more flag is one more fact that can miss.
- A template without state that only the server calls also turns the code on, because the flags read the render module of a page that the browser may never load. In a small app that used no other part of it, the core grew by 809 B gzip (8,711 to 9,520). A template with state did this before. A smaller cost needs to know which render modules the browser can load.
- No test renders all of `test/render` with its own flags. A run takes about 15 minutes, and its timing differences need a second look by hand.

## Stubs left

None.

## Gotchas

- A test that sets flags must call `vi.resetModules()` after the server render. The server import loads `runtime/features.ts` with each flag on, and the browser core reuses it.
- Not fixed: `rootWait` is off when no browser render has `await $memo`. A block outside `#loading` that reads a promise in markup then shows its body with empty text at once. The dev server, with every flag on, keeps the old content until the value arrives. 14 fixtures differ this way, such as `markupHost`. `docs/decisions.md` says the root boundary is in "a build where a browser render waits", so this is as decided, but dev and production differ.
- The check found no difference for the other flags. It does not cover `viewTransitions`, `scripts` in a real page, `bridges` across files, or client navigation.

## Proposed learnings

- A feature test must not depend on code that only some output of the compiler has | a component that awaits has no render function | packages/brumate/src/features.ts | no

## Verification

- `packages/brumate` suite: 237 files, 4573 pass, 5 expected fail.
- `pnpm build`, `pnpm typecheck`, `oxlint` (no errors), `oxfmt --check`: pass.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `pnpm e2e --only todos,tracker,website`: 10, 21 and 81 pass.
- `pnpm bench --only brumate --scenario todos`: JS before `load` is 15.2 kB gzip on `53307f02` and on the branch.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low. Two tests in `getFeatures` changed, and both only turn a flag on in more builds.
