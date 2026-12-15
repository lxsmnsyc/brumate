# Outcome: invariants-resume-roundtrip

## Built

- `packages/brumate/test/property/resume-roundtrip/`, one invariant per test, each named by its inventory row.
  - `values.ts`: generator of values as a graph of containers that refer to each other (shared references and cycles), and `differences(actual, expected)`, the oracle. It compares with `Object.is` (so `-0` and `0` differ, `NaN` equals `NaN`), compares holes apart from `undefined`, checks that the pairing of objects is one to one (sharing must stay), and for typed arrays checks the elements, the offset, the length and that views onto one buffer still share it. Leaves: numbers with `-0`, `NaN` and the infinities, bigint, hostile strings (`<`, `</script>`, `<!--`, `]]>`, lone surrogates, quotes, `${}`), dates (also invalid and at the limits), URL, URLSearchParams, Error and its subclasses (also a name of its own) and AggregateError, boxed Number, String, Boolean and BigInt, Headers, FormData, Event, CustomEvent, DOMException, AbortSignal, ImageData, all typed arrays (also Float64Array, BigInt64Array), ArrayBuffer, DataView, and an ArrayBuffer with views onto it. Containers: arrays with holes, objects (also null prototype, and `__proto__` as an own key), Map, Set. `reachesItself` finds the graphs that a known gap needs (below).
  - `page-source.ts`: `compilePage` compiles a `.brm` source and writes its modules, as the other page helpers do.
  - `page-state.test.ts` (RES-01, RES-02, RES-03, RES-05): a compiled page takes a graph as props (`first` and the list are one array, `held` is its last item), `render` writes the HTML and the state records with `next`, `root`, `route`, `nonce`, `params` and `build`, the document holds them (also the records that stream after the page), and the core reads them. Slots come out equal with sharing kept between a prop, a signal and a `#for` list; the item of each `#for` scope is the item of the list that the page read; a Request and a Response keep method, URL, status, headers and body; the records have no `<` (values with no code of its own) or no `</`, `<!` and `<script` (all values) and parse as scripts and nothing else; the attributes that a render sets (nonce, build, route, params with hostile strings) read back as set; a value that the format does not hold (symbol, RegExp, function, class instance, WeakMap) fails the render.
  - `html.test.ts` (RES-03): the HTML that `handleRoute` sends for a compiled page with strings in props, module state, text, an attribute, the `#head` title, a `#loading` body that streams late with its own `#head` title and a `#defer` answer. The oracle is the same page with plain strings: the document has the same elements and attributes in the same order, no script has `</script`, `<!--` or `<script`, and the text and attributes are the strings as UTF-8 holds them (a lone surrogate is U+FFFD).
  - `driver.ts`, `forest.ts`: made-up state without a compiled page, kept for what a compiled page cannot make (see Deviations). `writeState`, `writeStateWithSources` (items left out, as the `last` path of `serializeState`), `resumeScripts`.
  - `state-values.test.ts` (RES-01, RES-02): a promise of generated values that a later record settles gives the same value, shared with the first record.
  - `error-values.test.ts` (RES-01): the class, name and message of an error come back.
  - `state-scopes.test.ts` (RES-04, RES-05): a forest of scopes comes out of the core with the same kind, module, parent, owner, `c`, slots and items, with one comparison over all values, so a value shared by two scopes stays shared. Items that are left out because their list (an array or a Set) is in the state come from that list, and are the objects of the list that the page read. `packState` gives the same keys and groups for any order of number IDs.
  - `resume-dom.test.ts` (RES-06, RES-07, RES-08): the same generated component renders on the server and resumes, and renders in the browser after a click on a toggle, with the same props; the markup and the slots match at the start and after each click of a sequence (1 to 5). A second property does the same with string props, in text and in an attribute. A third: a `#loading` body that streams in after writes shows the current values and runs no effect.
  - `page-format.test.ts` (RES-11): the flag constants of `shared.ts` are the numbers that `website/docs/page-format.md` gives, and every attribute that `stateScript` can write is named in that page.
  - `devtools-record.test.ts` (the dev tools record): `decodeServerRecord(encodeServerRecord(r))` equals `r` when the record fits; a larger record gives a header that is short (at most 6000), plain, and decodes to the first logs, whole lists or none, and a message that is whole or a cut of it; decoding any text never throws.
  - `known-gaps.test.ts`: the `it.fails` pins for the Map and Set gap.
- Rows covered, `covered by` updated in `invariants-inventory/inventory.md`: RES-01 to RES-08 and RES-11. RES-10 now names `invariants-stores-navigation`.

## Counterexamples and proposed fix nodes

1. `state-cycle-key-order`
   - area: page state serialization, `packages/brumate/src/runtime/serial.ts` and server.ts `serializeState` (seroval cross-reference code). Doc: `website/docs/reference-serialization.md` ("Shared and cyclic references are kept") and the comment of `groupSource` ("Seroval keeps the order of a Set").
   - input: `m = new Map(); m.set(m, 1); m.set(null, 2)` as a slot; the same with `s = new Set(); s.add(s); s.add('x')`. Also any Map or Set that holds itself through a chain of Maps and Sets. Cycles through an object keep their order.
   - expected: the keys `[m, null]`, the members `[s, 'x']`, the order of insertion.
   - found: `[null, m]` and `['x', s]`. The code makes the entries that do not hold the container first, and adds the others after (`new Map([[null,2]])`, then `.set(m, 1)`). A `#for` over such a Set takes its item scopes from the order that the page read.
   - pinned: `known-gaps.test.ts`, three `it.fails` (two fixed inputs and a property over generated graphs, seed 20261209). The properties in the other files exclude these graphs.
   - impact: low. A container that holds itself is rare in page state.
2. `devtools-decode-shape`
   - area: `packages/brumate/src/runtime/devtools-calls.ts` `decodeServerRecord`.
   - input: the header `0`, `null`, `[]` or `%22x%22` (JSON of a number, null, an array or a string).
   - expected: a record or `undefined` ("Reads the header of the dev server, or undefined when the answer has none"; the brief: a record or `undefined`, never throws).
   - found: the result of `JSON.parse`: `0`, `null`, `[]`, `"x"`.
   - pinned: `devtools-record.test.ts`, DEV-04 (seed 20261209, shrunk input `"0"`).
   - impact: low. Only the dev server writes the header. No caller in `src` uses the function beside its own file.

## Deviations

- The values of a page go through a compiled page (`page-state.test.ts`, `html.test.ts`), as a review asked, so the records have the attributes that a render sets. The made-up state of `driver.ts` stays for: a forest of scopes of any shape and order (RES-04, RES-05 groups), the shape of items that are left out because their list is in the state (`writeStateWithSources`), and a promise that a test settles with a generated graph.
- The format types that `reference-serialization.md` lists and the generator does not make: `ReadableStream` (see Gotchas). `Request` and `Response` are checked in `page-state.test.ts` with their bodies, not in the graph, because their bodies are read with `await`.
- The brief asks for "the same slots, scopes and DOM" at the start of a resumed page. The core starts at the first event, so a resumed page with no event holds no scopes. The comparison of slots starts after the first click; the markup is compared from the start. Every case has at least one click in the component property.
- The component property compiles two pages per case, which takes about 0.7 s a case in happy-dom. Its runs are capped (25 for the component and string properties, 12 for the streamed body), so `FC_RUNS=2000` runs 2000 cases of every other property and these 25 or 12. Seeds are the default one (`FC_SEED`).
- The inventory row RES-09 (a field that the user edited before the code loaded) is not covered here. It is an `example` row about a form field, `early-input.test.ts` is its guard, and a property over the DOM of fields did not fit the node. The `covered by` of the row says so. RES-10 is with `invariants-stores-navigation`. RES-12 is covered by `invariants-block-machines`.
- The dev tools record is in no inventory row. Its tests are named DEV-01 to DEV-04 in the files; the orchestrator can add rows.
- The generated pages use no feature of the table of known divergences in `test/differential/data.ts` (refs, `#defer`, await). The table is not used as a list of counterexamples.

## Stubs left

- None.

## Gotchas

- `streamState` takes no item sources. `writeStateWithSources` repeats the `last` path of `serializeState` (`crossSerialize` of `packState(state, sources)` with `assignSharedRefsOnly`). A change of that path in `server.ts` needs the same change in `driver.ts`.
- The code that seroval writes for form data, and for typed arrays and buffers in some cases, holds a `<` of its own (`i < length`). The "no `<`" property excludes those values (`binary: false`). The `</`, `<!` and `<script` property includes them.
- `ReadableStream` is not generated: its record stays open until the stream ends, so a check waits for it. `Symbol`, `RegExp`, functions, class instances and `WeakMap` are not in the format; a test shows that the render fails with the error of seroval for each.
- A response is UTF-8, so a lone surrogate in a string comes back as U+FFFD. `html.test.ts` compares with `toWellFormed()`.
- A Set keeps `0` for `-0`. A test that builds items for a Set source must read them from the Set.
- A list item that equals its first slot (`Object.is`) goes in the `ITEM_SLOT` group, and one that does not goes in the `ITEM` group. A generated list with items that equal their slots makes groups of one, which are written whole.
- happy-dom keeps a lone surrogate, a NUL and a CR in text. A real browser changes them in the encoding and the parser, so the string property of `resume-dom.test.ts` cannot find a divergence there. `pnpm e2e` is the place.
- The tests set `// @vitest-environment happy-dom` and call `vi.resetModules()` for each case, so each case has a new core and no scope of an earlier case.
- `pnpm install --frozen-lockfile` is needed in a new worktree before the tests run.

## Proposed learnings

- A property over page state compares the whole state as one graph, not each slot by itself | sharing between slots and scopes is what the dedupe must keep, and a per slot compare cannot see a lost share | packages/brumate/test/property | no
- Mutate the runtime once after a property passes and see it fail | a property that cannot fail checks nothing, and a generator can miss the type that matters | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/resume-roundtrip`: 9 files, 22 passed, 5 expected fail (the pins), 39 s with the default runs (100, seed 20261209).
- `FC_RUNS=2000 pnpm --filter brumate test property/resume-roundtrip`: the same result, 39 s. The page properties of `resume-dom.test.ts` are capped at 25 and 12 cases (they compile two pages per case in happy-dom) and take most of the time; the other properties run 2000 cases in seconds.
- Mutations: recorded in `log.md`; each failed the named test.
- `pnpm exec oxlint packages/brumate/test/property/resume-roundtrip`: 0 errors, 0 warnings. `pnpm format:check` pass. `pnpm --filter brumate typecheck` after `pnpm --filter brumate build`: pass.
- No file under `packages/brumate/src` changed (`git status` shows the test folder and docs only).

## Size

- Estimated M, actual M. The state properties were quick; the page properties and the wrong first versions of the oracles took the time.
- Risk estimated low, measured low. The tests pass on the current code and change no source.
