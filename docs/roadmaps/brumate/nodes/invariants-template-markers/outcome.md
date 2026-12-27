# Outcome: invariants-template-markers

## Built

`packages/brumate/test/property/template-markers/`, one invariant per test, each named by its inventory row.

- `tree.ts`, `walk.test.ts` (TPL-01, TPL-02, TPL-04, TPL-10): generated HTML trees with `b-x` elements and `<!--x…-->` placeholders in a random order of numbers (elements, text, void elements, tables with sections, lists, selects, SVG, plain comments). `template` and `clone` give, for each number, the node at the path and of the kind that a plain DOM walk of a second parse finds. The shape of the clone is the generated tree. No `b-x` is left. Two clones share no node.
- `forest.ts`, `markers.test.ts` (TPL-05, TPL-06): generated forests of nested block, insert and item markers, anchored elements, and comments that only look like markers. `rangeEnd` returns the end marker of each range, `findComment` and `findElement` return the node of each key (also for markup that others add while the observer runs, and after nodes leave and come back), and no key finds a comment that is not a marker.
- `insert-html.test.ts` (TPL-09): a page whose core runs. `insertHTML` of HTML whose keys equal the keys of markup that others inserted just before: `findComment` gives the new nodes, also after the observer callback, and still gives the nodes of earlier markup with other keys.
- `text-writes.test.ts` (TPL-07): a click that moves value between signals leaves every sum as it was, in text next to text, adjacent inserts, an element's whole content, a `<textarea>` and a cell. A `MutationObserver` sees no mutation in the resumed page and in the browser render. A click that changes the sum shows the text changing (the control).
- `markup.ts`, `dom.ts`, `pages.test.ts` (TPL-02 to TPL-06, TPL-10, TPL-11): a generated component (text next to inserts, adjacent inserts, empty text, `null`, a constant, `#if`, `#for`, `#key`, `#switch` first and last in a parent and nested, void elements, `<textarea>`, lists, tables with sections, selects, attributes with an insert or a template string) renders twice in one page: from the server and resumed, and by the browser after a click. After the start and after each of up to five clicks the two show the same markup, the block markers have the same anchor and branch, both show the text that the spec and the clicks give (`expectedText`, from the semantics of inserts and blocks alone), each element that an item scope keeps at the top of its body has its `b-b`, each start marker has its end marker in the same parent with the same letter, no start key is twice, no placeholder is left, and the runtime finds the node of each marker (its scope's kept node, else `findComment`) and each anchor (`findElement`). The test checks that the renders called `clone`, `keepText`, `putText`, `fillBranch`, `fillList`, `markBlock` and `place`.
- `known-gap` in `pages.test.ts`: the `it.fails` pin below.

| Claim                                       | Compiler                                    | Runtime                             | End to end page                           |
| ------------------------------------------- | ------------------------------------------- | ----------------------------------- | ----------------------------------------- |
| TPL-01 walk reaches the marked nodes        | mutation of `b-x` numbers                   | `walk.test.ts`                      | `pages.test.ts`                           |
| TPL-02 parser keeps markers in place        | `template.ts` placeholders, `pages.test.ts` | `walk.test.ts` (explicit `<tbody>`) | `pages.test.ts`; implied `<tbody>` pinned |
| TPL-03 cloned, server and resumed DOM agree | -                                           | -                                   | `pages.test.ts`                           |
| TPL-04 anchor resolves to the right kind    | -                                           | `walk.test.ts`                      | `pages.test.ts`                           |
| TPL-05 `findComment` and `findElement`      | -                                           | `markers.test.ts`                   | `pages.test.ts`                           |
| TPL-06 start and end markers match          | -                                           | `markers.test.ts`                   | `pages.test.ts`                           |
| TPL-07 same text writes nothing             | -                                           | `text-writes.test.ts`               | `text-writes.test.ts`                     |
| TPL-09 insert indexes once, new wins        | -                                           | `insert-html.test.ts`               | -                                         |
| TPL-10 void and raw text, table parents     | `pages.test.ts`                             | `walk.test.ts`                      | `pages.test.ts`                           |
| TPL-11 nested blocks fill or render inline  | `pages.test.ts`                             | -                                   | `pages.test.ts`                           |

Rows covered: TPL-01 to TPL-07, TPL-09 to TPL-11. `covered by` of `invariants-inventory/inventory.md` is updated.

## Counterexamples and proposed fix nodes

1. `table-rows-block-markers`
   - area: markers of a block in a table. The compiler (`codegen/markup.ts`, BRM185 in `nesting`) or the server render (`runtime/server.ts`).
   - input: a block of rows straight in a `<table>`, with no `<tbody>`: `<table>#if (f) {} #else {<tr></tr>}</table>` (also `#for` of `<tr>`). Found by the page property at seed 20261209 and shrunk.
   - expected: the start and end marker of the block are in one parent, as `page-format.md` and `rangeEnd` need, or the compiler reports it as BRM185 does for `<p>` around `<div>`.
   - found: the server writes `<table><!--b1:12:1--><tr></tr><!--/b--></table>`. The parser puts the implied `<tbody>` around the row and the end marker, not around the start marker: `<table><!--b1:12:1--><tbody><tr></tr><!--/b--></tbody></table>`. `rangeEnd` finds no end marker (the "Missing end marker" error). The HTML spec gives the same tree in Chrome. The compile gives no warning.
   - pinned: `pages.test.ts`, `it.fails` "TPL-02: the markers of a block of rows straight in a table stay in one parent".
   - impact: medium. A table written without `<tbody>` and a `#for` of rows is common markup. `control-flow.md` shows `<tbody>` in its table, so the docs steer away from it.

## Deviations

- TPL-08, TPL-13 and TPL-14 are `example` rows, and a generator did not fit them: TPL-08 needs `#template` calls with their arguments, TPL-13 a scope that a replace finds, TPL-14 the document title. They are not covered here, and `covered by` says so. Guards: TPL-08 the `#template` tests of `resume.test.ts` (1802, 2627 to 2667), TPL-14 `resume.test.ts` 3109 to 3148, TPL-13 none (`templateNodes` in `inserts.ts` has no test). TPL-12 belongs to `invariants-scope-lifetimes`.
- Rows straight in a `<table>` (no `<tbody>`) are left out of the three-way compare: happy-dom gives an implied `<tbody>` to the HTML of the body but not to `<template>` content, so the two renders differ in the test only. The pinned counterexample covers the part that does not depend on that.
- `#offscreen`, `#client`, `#try`, `#loading`, `#portal`, components with children, spreads, dynamic tags and `#template` calls are not generated: `block-machines` owns the blocks, and the others need an oracle of their own.
- The oracle of `findComment` follows the runtime: the start comment of a text insert of cloned markup is on `scope.n[anchor]`, not in the index. The test accepts either, as `text()` and `blockStart` do.
- The page property is capped at 500 cases and the text write property at 300, for `FC_RUNS` above that.

## Differences between happy-dom and Chrome

Each is a case for `pnpm e2e` in place of a property:

- `<template><table><tr>` keeps no `<tbody>` in happy-dom. Chrome adds it. A bare `<tr>` at the top of a `<template>` is a different case (the "in template" mode of the spec keeps it as it is). The walk of a template that holds rows straight in a table (`encodeWalk` after the parser's changes, the reason for `parseTemplate`) needs a real browser.
- `<textarea><!--x0--></textarea>` keeps a comment in happy-dom. Chrome reads the content of a `<textarea>` as text. The generator puts no marker there.
- The same table HTML gives an implied `<tbody>` in the body but not in `<template><table>`, so a cloned and a parsed table differ in happy-dom only.
- Cheapest e2e check: one page with `<table>#for (r of rows) {<tr>…</tr>}</table>` and a button that adds a row. Load it, click, and expect no `Missing end marker` error. It checks the pinned counterexample in Chrome and, once fixed, the compile error.
- Foster parenting (text or an element that does not belong in a table moves out of it) is not done. The generator makes no such markup; an e2e page with a `<table>` that holds a `{text}` would check the comments that keep working there (`decisions.md`).

## Stubs left

- None.

## Gotchas

- `parseTemplate` and `encodeWalk` are not exported. A cut of `codegen/template.ts` or `markup.ts` must keep `template`, `clone` and the helpers that the page property lists.
- `findComment` does not find the start comment of a text insert or a block in cloned markup by key when the scope keeps it. A change that stops keeping it must index the comment.
- `insertHTML` takes the records of the observer twice, before the insert (indexes them) and after it (throws them away). The test for TPL-09 asks for a key that only the earlier markup has, because the second take hides the first from a same-key test.
- Handlers of the generated component count themselves in `globalThis.propertyClicks`, and `click` waits for that count. A test that needs no wait on a click would run faster still, but a handler that loads code takes a few milliseconds the first time.
- `pnpm --filter brumate typecheck` is rewritten by the RTK hook to a `tsc` call that fails in this repo. `pnpm exec tsc --noEmit` in `packages/brumate` is the same check.

## Proposed learnings

- Compare the browser render with the server render in one open page, with a counter in each handler | one compile and one open give 25 cases in 2 s, where two pages and a wait on the DOM gave 3 s a case | packages/brumate/test/property | no
- Mutate each helper of a render once and read which helper the generated renders call | a mutation of a helper that no generated case calls survives, and the table of helper counts shows it | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/template-markers`: 5 files, 8 passed, 1 expected fail (the pin), 6.4 s with the default runs (100, seed 20261209).
- `FC_RUNS=2000 pnpm --filter brumate test property/template-markers`: the same result, 31.5 s. The page property ran 500 cases and the text write property 300.
- Mutations: 20, listed in `log.md`. Four survived at first (insert records, `putText`, `markBlock`, the `b-b` at the top of a clone), and each led to a stronger test; all 20 are caught now.
- `oxlint` on the folder: 0 errors, 0 warnings. `pnpm format:check` pass. `tsc --noEmit` and `tsc --noEmit -p tsconfig.elements.json` in `packages/brumate` pass after `pnpm --filter brumate build`.
- No file under `packages/brumate/src` changed.

## Size

- Estimated M, actual M. The page property and the mutations that survived took the time.
- Risk estimated low, measured low. The tests pass on the current code and change no source.
