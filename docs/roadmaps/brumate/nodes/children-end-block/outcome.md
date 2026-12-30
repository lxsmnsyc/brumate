# Outcome: children-end-block

## Built

- A render of children reads each value that the children use from its slot again: `count = $$b.latest($$s1, 1, count)`. Until the scope has its values, and after the scope is gone, the variable keeps its value. A `const`, the value of `$getContext`, and a `let` or signal that nothing writes or binds, are not read again.
- `plan.ts` finds these values: those that the children name, followed through each function and `#template`, in the scope that wrote the children and in each scope around it.
- `$$b.children` takes no export. `checkExports` and the third argument are gone. Templates and functions next to the closure read the same variables, so they show the same values.
- A `const` that a render of children assigns is emitted as `let`.
- `parser.ts`: the `#key` and `#portal` nodes end after their body.
- `plan.ts` `clientState`: the code of the export ends before the body of a `#portal` or `#key` at the end. It covers the body when each value that the body reads or calls has a slot without it, and the body renders no component.
- `portal-leftovers` loaded the export of a `#template` that a handler or an effect renders. No render in the browser passes an export now, so that code and the `loadedFunction` export of `runtime/client.ts` are removed. `trees.ts` no longer ends the children of a `host` with an element, and `portals.test.ts` has a case for it.
- A server page calls the export, as before. The export uses only functions that the browser code of the page already has. Children that reach another one behave as before.
- `.changeset/children-end-block.md` (patch).

## Proof

- `children-fresh.test.ts`: 17 kinds of value, at the top, through two components, in a list item, in a block, in a dynamic tag, inserted twice, inserted by a handler, and on a server page. The value changes while the children are hidden and again while they show. base (`src` of ba2e72af): 52 of 120 fail. branch: all pass.
- The design agrees with `docs/decisions.md`: the values are current when the children are inserted again.

## Not fixed

A server page calls the export. These still fail with `is not defined` there, as before:

- A value that only a `#template` reads and no other browser code does, such as a `const`, a prop or a template parameter.
- A function that calls a `#template`, and a function that the browser code of the page does not have.
- Children that end in a `#portal` or `#key` whose body reads a value that the browser does not have already.

In a block of the browser and on a server page, on base and branch:

- A `#template` that reads a name which a nearer declaration shadows where the children call it keeps the old value.
- Children that show twice at once: a write reaches one copy. The next insert shows both.
- A memo that throws, read inside a `#try` in the children: the error leaves the `#try`.
- A memo that throws and is read only under a guard in the children breaks the whole insert.
- An import read in a `#portal` body in children compiles to an update part that uses it without an import.
- A handler that writes a signal as the target of `for (a of …)`, `for (a in …)`, `a! += 1` or `(a as number) = …` compiles to code that does not parse.

## Deviations

- The brief expected one range function for four places. The fix is in the parser and in the render of children.
- `#defer` has no case in the children tests: in such children it is the error BRM217. The parser test covers its range.
- `children-exports.test.ts` now lints each export of the render tests, as none is passed by a browser render.

## Stubs left

- None.

## Gotchas

- A variable that compiled code emits as `const` and that a render of children assigns needs `Emitter.keyword`.
- In an object literal of the parser, parse every part before `end: this.pos`.

## Proposed learnings

- A closure that renders again must read its values from their slots | the variables of the first render do not change with a write | packages/brumate/src/codegen/markup.ts | yes, children-fresh.test.ts
- A node's `end` is read after all of its parts are parsed | a property that parses after it leaves the range short | packages/brumate/src/parser.ts | yes, test/parser.test.ts

## Verification

With `--maxWorkers=2`, on 983ad50e (`fix/portal-leftovers`):

- `pnpm --filter brumate test`: 243 files, 5085 pass, 26 expected fail.
- `@brumate/ui`: 89 files, 940 pass, 1 expected fail.
- `pnpm build`, `pnpm typecheck`, `oxfmt --check` and `check:samples` (72 samples) pass. `oxlint` gives no errors.
- `pnpm e2e --only ui,todos,tracker,website`: 62, 10, 21 and 81 pass.
- Every `.brm` file of the repo and every page of `property/scope-lifetimes` (452 different files), base against branch: the server module and the client entry are the same, so the page state is too. Render modules, update modules and handler parts with templates differ. No client module gains or moves an import or a function.
- Snapshot changes, in `render/list.txt` and `render/parent.txt`: the third argument of `$$b.children` is gone, with its `$$n0` import and alias. Their children read a `const` that nothing writes, so they read no slot again.

Sizes, gzip:

- `todos`, JS before `load`: 15,461 B, base 15,473 B.
- `examples/ui`, all client JS in `.output/public`: 240,558 B, base 239,954 B (+604 B, 0.3%). Raw: 958,766 B, base 958,170 B. A render of children has a line for each value that it reads.

## Size

- Estimated S, actual M. The design changed after review.
- Risk estimated medium, measured medium. Every render of children in the browser changes.
