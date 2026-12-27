# Outcome: portal-moves-children

## Built

The three cases of the brief are fixed.

- Current values: `$$b.children` takes a third argument, the export of the children (`n0` and so on). An insert after the render that made the children calls it, so it reads the state of that time (`runtime/client/children.ts`, `codegen/markup.ts`, `codegen/client.ts`, `codegen/render.ts`, `codegen/template.ts`). This also applies to an `#if` around `{children}` that opens later. Children that read no value pass no export.
- `checkExports` in `plan.ts` passes the export only when everything the children name is an import, a name of the module script or a value with a slot. Children that name a `#template` or a function pass none, and the browser keeps the closure of the render, as on the base. Page state, `slots()` calls, warnings and compile errors are the same as on the base.
- A `#portal` in children: the close of a portal also destroys the portals in children that a leaving scope inserted (`runtime/client/scopes.ts`, by `Scope.t`).
- Navigation: a partial navigation moves the `#portal` content of the new routes to the page, removes the new page's copies of what the kept layouts wrote, and removes the content of the old routes (`runtime/navigate.ts`, `runtime/client-routes.ts`).
- Tests: the two pins in `test/property/scope-lifetimes/portals.test.ts` are plain tests, the two filters of the property are gone, and a `modal` of `trees.ts` can hold a portal. Added: an `#if` case, a page with a signal named `n0`, and `navigated-portals.test.ts`.
- `children-templates.test.ts`: templates called from the markup, through functions and through an arrow function, with a constant and with a signal (browser cases pass, server cases of a constant are `it.fails`), templates that read a field of an object, and which children pass the export.
- `children-exports.test.ts`: no passed export of the render fixtures, and of four risky shapes, reads a name it does not declare.
- `.changeset/portal-moves-children.md` (patch).

## Proof

- base: 7044532c, before the rebases. The two `it.fails` pins of `portals.test.ts` show cases 1 and 2. `navigated-portals.test.ts` with the old `navigate.ts` fails 2 of 2: the two portals of the route do not arrive.
- branch: `pnpm --filter brumate test property/scope-lifetimes` passes. Seeds 4, 5 and 6 of 150 pages pass.
- A comment `<!--Please-->` before the portals: with `appendPortals` testing only the first letter, 2 of 2 fail, as the comment and all that follows it move too. It now matches `^P[\d.]+$`. `removePortals` matches whole comments of a set. A portal in a portal is written by the server as its own range, after nothing but its content, and the test has one in the layout and one in the route.
- Templates in children: on a server-rendered page, 4 cases of `children-templates.test.ts` fail with `is not defined`, on the base and on the branch.
- All 1752 `.brm` files of the repo (22 do not compile alone), base compiler against branch: 0 differences in server output, `setSlots` calls, warnings and compile errors. No `$$b.children` call passes an export that reads a name it does not declare. Of 4225 `nN` exports, 8 that no call passes do (`AutocompleteStateDemo.brm`), on both.
- Compile time, best of 3, base then branch, on a loaded machine: 200 chained templates and 20 components, 727 and 579 ms (signal: 500 and 510 ms); 20 templates and 100 components, 79 and 78 ms (signal: 85 and 78 ms).

`todos`, JS before `load`, gzip (`pnpm bench --only brumate --scenario todos`, `browser.total.jsGzip`): 15,509 B on f728c0ac, 15,537 B on the branch (+28 B). JS in `dist`: 36,167 B to 36,196 B. Measured before the last change of `plan.ts`, which changes no runtime code.

## Deviations

Edits outside `owns` and `shared`:

- `codegen/markup.ts`: the compiled call passes the export. Without it the runtime has no way to read current values.
- `codegen/client.ts`: each export that is passed gets a `$$` name, which no name of the source can hide, and code that lands outside the update part passes none.
- `codegen/render.ts`: a render module imports the exports from the client entry.
- `codegen/template.ts`: the clone pass accepts `}, $$n0);` as the close of a function. Without it, 14 bodies of the test pages built HTML.
- `runtime/navigate.ts`: moves the portal content of new routes (case 3).
- `runtime/client-routes.ts`: removes the copies and the old content. Only it knows which scopes the page keeps.
- `plan.ts`: `checkExports` and the `again` flag, which say which children pass their export. The slots are not changed.
- Two render snapshots: the `$$n0` name, the argument and the import.

## Stubs left

- None.

## Gotchas

- Case 1 stays as on the base for children that name a `#template` or a function, such as `{format(price)}` or a handler named by its function: in a block that the browser rendered, they keep the values of their first render. A rule that follows those shapes missed one in each of three reviews, so this one does not follow them.
- Open question for the maintainer: children that call a `#template` that reads a value the page state does not hold fail with `is not defined` when the browser renders them again on a server-rendered page, as on the base. A fix needs new values in the page state. Pinned with `it.fails` in `children-templates.test.ts`.
- Children written in code that lands outside the update part (a `#template` that a handler or an effect renders) pass no export too.
- `appendPortals` and `removePortals` read only the top level of the body, where the server writes portals.
- `#if (open) { {children} }` with no scope of its own leaves a portal of the children in the page when it closes, only when the server rendered the block open (tested by the reviewer).
- From reading the code, not tested: navigation that drops a route leaves the content of its `#portal (target)` in the target.
- A `#head` in children adds a copy only when a portal moves (tested by the reviewer).
- The orchestrator gives the handler template, `#if`, `#portal (target)` and `#head` cases their own node.
- happy-dom drops top-level comments when `DOMParser` reads markup with no `<html>`, so a navigation test with portals needs a full document.

## Proposed learnings

- A change to what client code reads changes the page state, so compare `slots()` calls of the repo's files with the base | a patch must not send new values | packages/brumate/src/plan.ts | yes, a test of the server output
- Compiled code that names a module export uses a `$$` name | a name of the source hides a bare one | packages/brumate/src/codegen | yes, portals.test.ts
- A function close that codegen writes must be known to `cloneLines` | the body builds HTML otherwise | packages/brumate/src/codegen | yes, clone-bodies.test.ts

## Verification

With `--maxWorkers=2`, on a machine shared with other agents, after the rebase onto 5f8dea85:

- `pnpm --filter brumate test`: 229 files, 4485 pass, 7 expected fail.
- `@brumate/ui`: 88 files, 937 pass, 1 expected fail, 1 timeout at 5 s (`field-stores.test.ts`, which compiles every part). The file passes alone, 2 of 2.
- `pnpm build`, `pnpm typecheck`, `oxfmt --check` and `check:samples` (72 samples) pass. `oxlint` on the changed files gives warnings only.
- `pnpm e2e` did not run.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured medium. The compiled code of every component with children changed.
