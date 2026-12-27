# Outcome: invariants-server-streaming

## Built

- `packages/brumate/test/property/server-streaming/`:
  - `streaming.test.ts`: every page is checked against a model built from the generated spec alone (`expectPage`: the text, fallback or catch of each body; `modelIds`: the `b-b` scope of each body from the numbering of decisions.md, where each `#try` and `#loading` block takes the next boundary number of its space). The streamed pages of two schedules and the page in order are all compared to it (STR-01, 02, 10), with STR-07 (no body follows an in-order page). The failing pages check the streamed page (STR-05, 14: the exact number of `b-fail` and `b-catch` records) and the page in order (STR-02, 06). STR-06 has its own property: a `#try` body that opens a `#loading` block and then throws (first on the page or after other blocks, also nested) leaves no scope of its own, and the other scopes are numbered as in the same page where it does not throw. STR-08 (the first chunk is the whole document), STR-09 and 11 (a second `#defer` render finds the boundary and numbers it the same), STR-13 (the signal aborts, no more chunks). `describe('documented behavior and known gaps')` holds a passing example for STR-13 and two `it.fails`.
  - `escape.test.ts`: `escape`, `escapeAttribute` (no raw `<`, `&` or `"` left, a parser reads text and a double-quoted attribute back to the input, for any string with lone surrogates and `\u0000`) and `mergeAttributes` (empty set changes nothing, later value wins, the classes of both sides apply, style variables come first). Rows STR-15 to STR-17 are new in `inventory.md`.
  - `pages.ts`, `defer-pages.ts`, `dom.ts`: generators and a happy-dom swap runner. A page is a tree of `#loading` bodies (some in `#try`) that read memos waiting on gates; a schedule opens the gates in a generated order, early or late, or rejects them.
- `inventory.md`: the `covered by` column of STR-01 to 11, 13 and 14 names the test file, and STR-15 to 17 are added. STR-12 stays with `invariants-update-order`. `#defer` (left by `invariants-block-machines`) is covered by STR-01, STR-09 and STR-11.

## Proof

Nodes that fix a problem: not applicable.

## Deviations

- Two oracles are weaker than the brief says. happy-dom does not turn `\r` into `\n` or change `\u0000` as a browser does, so the read-back oracle is the identity. STR-13 checks the abort and the chunks, not "starts no new work" (see the counterexamples).
- STR-06 has a property of its own now (a `#try` body that opens a block and throws). It catches the `>=` to `>` mutation of `madeAfter`. The thrown body is a leaf, and the buttons of the streamed page are not compared, because of counterexample 2.
- The brief asks for generated delays and fake timers. The runs use the arrival order only: each gate opens on its own turn of the event loop, in a generated permutation, early (before the render) or late. Delays between turns change nothing the server can see, since it reacts to the order of settled promises and not to their times, and fake timers would hide the turns that make a late body stream.
- STR-13: counterexample 2 of the first report (a memo starts after the reader left) is accepted as documented behavior (decisions.md line 50 promises the abort and no more bodies). The inventory row is changed to say so, and a passing example pins the behavior. No fix node.
- STR-06 in the inventory is reworded: the scopes inside a `#try` that throws are all dropped, and the numbers it took stay.
- A `#loading` body that awaits a memo and a promise never settles on the server, so the generated pages read the shared memo through a second memo only.

## Counterexamples

### Fix node proposal 1

- id: `fix-in-order-catch`
- area: `runtime/server.ts`, in-order render (`rendersInOrder`, `inlineBodies`)
- input: seed 20261209; an unguarded `#loading` body 0 that holds a `#try { #loading { ... } } #catch { ... }` body 1, where gate 1 rejects (the `it.fails` test `STR-10` in `streaming.test.ts`).
- expected: the page in order shows the `#catch` of body 1, as the model and the streamed page do.
- found: the page in order shows `<i>wait1</i>` (the `#loading` fallback) and no catch.
- The properties leave the pages of this shape out of the in-order check (a filter on `nestedCatch`), and the `it.fails` test pins the shape.

### Fix node proposal 2

- id: `fix-stream-child-before-parent`
- area: `runtime/server.ts`, order of the streamed bodies
- input: seed 20261209; every gate open before the render; `#try` body 0 holds a plain `#loading` body 1 and a `#try` body 3, and body 1 holds a `#try` body 2 that opens a `#loading` block and then throws (the `it.fails` test `STR-06` in `streaming.test.ts`).
- expected: body 1 shows, with the catch of body 2, as in the same page where body 2 does not throw.
- found: the template of body 1 (`b-l="0.0.0"`) is sent before the template of body 0 that holds its marker, so its swap finds no marker and does nothing, and body 1 keeps its fallback `wait1`. The same page without the throw has no templates at all.

## Observations (not counterexamples)

- Two failed bodies in one `#try` send two `b-catch` records for the same key (`b-catch="0:0"` twice), whatever the order. The test pins the count as one record for each failed body. The loader of the browser is not tested here.
- A later `class: undefined` in `mergeAttributes` erases an earlier class, as `{...a, ...b}` does for any name. decisions.md says the `class` values all apply, and does not say about `undefined`. The test follows the code.
- A `#try` body that throws keeps its boundary number: the blocks after it keep the numbers they have when it does not throw (decisions.md, the bodies of `#try` are numbered after an ID of the block). The scopes inside the `#try` are all dropped, `#loading` ones too, so STR-06 of the inventory now says that.

## Stubs left

- None.

## Gotchas

- The swap script of a stream keeps `$bN`, `$bQ` and `$bW` on the global object. A test that applies many streams in one process must call `resetSwaps()` between them (`applyStream` does).
- A `<template b-c>` is put in place by the loader of the browser, not by the swap scripts. Query the output of `withCatches`, not the document.
- `reader.cancel()` makes a pending `read()` return `done`, so a test cannot tell a left stream from an ended one without a flag of its own.
- Replacing `read`'s `'done'` branch makes a page hang, so a mutation of it is a timeout, not an assertion.

## Proposed learnings

- Test helpers that run swap scripts reset the globals of the stream before each run | the swaps keep counters on `globalThis` that leak between property runs | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/server-streaming`: 17 passed, 2 expected fails, 2.4 s.
- `FC_RUNS=2000 pnpm --filter brumate test property/server-streaming`: same, 45 s, no property capped.
- Mutations: see `log.md`; every clean mutation failed a test (one hangs), `madeAfter` included.
- `oxlint` on the folder: 0 errors (warnings of `no-await-in-loop`, `no-map-spread` and shadowing remain). `pnpm format:check` pass. `pnpm --filter brumate typecheck` pass after `pnpm --filter brumate build`.
- No file under `packages/brumate/src` changed.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low. The two failed properties at 2000 runs were bugs of the test itself.
