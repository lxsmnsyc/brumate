# Outcome: invariants-block-machines

## Built

- `packages/brumate/test/property/block-machines/`, one machine per block kind. Each file has its states and transitions in the header comment.
  - `harness.ts`: `prepare(name, source, extra?)` compiles a page once, with the components of `extra` and a `./gate.ts` memo gate. `open(prepared, props, { lateChunks? })` renders it on the server (settling every load at once), appends the stream chunks (or leaves them to `stream()`), resumes it in happy-dom and starts the loader with an `onError` that records errors. It stops the page of the earlier case. `gate()` lists the loads that the browser started, which a command settles. `settleTo(read, expected)` waits for the page, then 4 ms for late changes.
  - `if.test.ts`: `#if` chains and `#switch` (BLK-01). The index of each block is a function of one number. Checks the DOM text, that nothing else is in the container, that an unchanged index keeps its nodes and a changed one makes new nodes, and that a server render and a browser render of the same state agree.
  - `for.test.ts`: keyed `#for` with `#else` (BLK-08, BLK-09, BLK-10). Any subset in any order as the next list. Checks list order, kept keys keep their element, a key that left and returns gets a new element, the old element is out of the document, the fallback shows exactly when the list is empty. Each row is a component with a counter, inside an `#if`, so a kept key keeps its scope (the counter) and a new or returning key starts at 0. A second property covers repeated keys (see Gotchas).
  - `key.test.ts`: `#key` (BLK-02). New value renders the body again with its own state back at 0; an equal value or a write of another signal keeps the nodes.
  - `try.test.ts`: `#try`/`#catch` with `reset` (BLK-04). The first error stays, a later value changes nothing, `reset` renders the body again. A second property (RES-12) has two sibling `#try` blocks with server catch records: a record replaces only its own `#try`, and each block follows its own table.
  - `tag.test.ts`: dynamic tags (BLK-03), an element tag (`<{tag}>`) and a component tag (`<{pick === 'a' ? A : B}>`). Same tag or component, also at the first update after resume, keeps the element and the component scope (its counter); a new one renders again and the old nodes leave.
  - `client.test.ts`: `#client('visible')` with a fallback (BLK-05). The test stubs `IntersectionObserver` and holds the body's memo load with the gate. The fallback stays and shows the current count until the load settles, then the body replaces it once.
  - `loading.test.ts`: `#if` > `#try` > `#loading (memo)` with an async memo whose loads a command settles (BLK-07, BLK-12, BLK-13, BLK-15, BLK-17, ORD-21, SCP-20). Commands: next, toggle, reset, settle (resolve or reject any pending load). Also `inc` (BLK-14, `give`): the body reads a counter that changes while the fallback hides it, and every body, hidden or shown, shows the current count. A second property opens the page with the stream chunks late (swap during resume): writes before the chunk arrives, and the streamed body shows the current count. Checks the visible part (body, fallback or catch), that a superseded load does not apply, that the memo starts one load per new input and none on its own, a rejection shows the catch once, and no `brumate:error` fires.
  - `offscreen.test.ts`: `#offscreen` (BLK-06, SCP-16). Shown, hidden and unrendered states, `display` restored, top-level text, same nodes and input value, and the exact effect log. The effect oracle is the docs': cleanup on hide, nothing runs while hidden, on show an effect that ran before or whose values changed runs once with the current values. A fixed case covers an effect that never ran: it does not run at show, and runs once at show after a write while hidden.
- Seven `it.fails` tests pin the counterexamples below (the second counterexample has two: open and reset; the fifth has a property and a fixed case).

## Counterexamples and proposed fix nodes

All four are fixed inputs, not seed-dependent. Each is an `it.fails` with the input in a comment.

1. `try-binding-throw`
   - area: `packages/brumate/src/graph.ts` `tryCatchesClient` (and the client table `t`).
   - input: `#try { <p>{check(v)}</p> } #catch (error) { ... }` with no other browser code in the body; start with `v = 1`, then set `v = -2` so `check` throws.
   - expected: `#catch` shows `Error: bad-2` (effects.md, "Errors in the browser": the error of a binding that a write reaches goes to the nearest `#try`).
   - found: `ok1` stays, `brumate:error` fires, the catch body is not shipped. With an `$effect` in the body the same page passes.
   - pinned: `try.test.ts`, `catches the error of a binding that throws on an update, with no other browser code`.
2. `loading-reopen-pending`
   - area: `packages/brumate/src/runtime/client/waits.ts` `held`/`branches.ts` (fresh body in the browser).
   - input: `#if (shown) { #try { #loading (user) {...} #else {fallback} } #catch ... }`; toggle off, `id++` (load starts), toggle on. A reset of the `#catch` while the memo loads does the same (pinned apart: `shows the fallback when reset renders the body while the memo loads`, input: next, reject it, next, resolve it, next, reset; found `user:v3:0`).
   - expected: the fallback shows while the named memo is pending (BLK-07).
   - found: the stale body (`user:v1`) shows, no fallback, and a later load does not hide it. When the body was open before the load, the fallback shows correctly.
   - pinned: `loading.test.ts`, `shows the fallback when a block opens while its memo loads`. The machine does not open or reset while the memo loads.
3. `loading-reopen-error`
   - area: browser render of a block whose memo holds an error (`waits.ts`, `errors.ts`).
   - input: toggle off, `id++`, reject that load, toggle on.
   - expected: the block opens and the `#catch` body shows `Error: boom2`. effects.md, "Errors in the browser": a memo that holds an error, "Each read of it throws, so the error goes to the nearest `#try` around the code that read it". The new body reads it inside a `#try`.
   - found: the block stays closed, the error goes to `onError`, nothing shows.
   - pinned: `loading.test.ts`, `shows the catch body when a block opens while its memo holds an error`. The machine opens only when the memo is ready.
4. `offscreen-hidden-text-update`
   - area: `packages/brumate/src/runtime/client/branches.ts` `offscreen`, `Saved` (text nodes of a body that the browser rendered).
   - input: `#offscreen (on)` hidden at the start (server renders nothing); toggle (render), toggle (hide), write `count` that the top-level text `Total {count}` reads.
   - expected: no text of the body outside the hidden elements (BLK-06).
   - found: the dynamic text node shows `1` in `main` while the body is hidden. A server-rendered body does not do this.
   - pinned: `offscreen.test.ts`, `shows no top-level text while a body that the browser rendered is hidden`. The machine does not write while such a body is hidden.

5. `for-repeated-key-update`
   - area: `packages/brumate/src/runtime/client/lists.ts` `list` (the `previous` map keeps one old row per key).
   - rule (maintainer, as Solid's `mapArray`): every occurrence of a repeated key has its own row; on an update repeated keys reuse the old rows in order (first old copy for the first new copy), old copies left over close with their scope and cleanups; no warning, no error.
   - input: a list with a repeated key (server render of `[0, 0]`, or a browser render of it), then apply `[0, 0]` again. Also `[1, 1]` then `[1, 1, 1]`, `[1, 1, 1]` then `[1, 1]`, and `[0, 0]` then `[0]` (shrunk by the property).
   - expected: 2 rows (3, 2 and 1 for the others), the old copies reused in order, the rest disconnected.
   - found: the old copies stay in the page and the new rows are added: 3 rows, then 4, 4 and 2. A first render (no earlier rows) gives one row per place, on the server and in the browser.
   - pinned: `for.test.ts`, `shows two rows when [0, 0] is applied again, from the server and from the browser` and the property `gives each occurrence of a repeated key a row, and reuses old copies in order` (seed 20261209).

## Deviations

Rows of the brief that have no browser model here, with the reason:

- `#defer`: covered by `invariants-server-streaming` (STR-01, STR-09). It has no BLK row.
- BLK-11, windowed list: happy-dom has no layout or `IntersectionObserver`, so only e2e can drive it. The inventory row says `e2e`.
- BLK-16 (code loads once, handlers start in order): assigned to `invariants-update-order`, not to this node.
- `#await` as its own block does not exist; it is `await $memo(...)`, covered through `#loading` and `#try`.
- Partly covered, as effects of other machines and not by their own models: BLK-12 (the count of waits and `done` once, seen as the visible state after any order of settles and closes), BLK-13 (superseded load), BLK-15 (a rejection shows the catch once), BLK-17 (one load per input, none on its own). The internals (`join`, `leave`, `until`, `fault`) are not driven directly.
- Swap during resume: one property in `loading.test.ts` (writes before a streamed body arrives). Other swaps (a `b-fail` record while a user event runs) are not driven.
- `#loading` loads come from a memo gate in the temp dir, not from `waits.ts` helpers.
- The model-excluded steps (open or reset while the memo loads or holds an error, a write while a browser-rendered `#offscreen` body is hidden) are listed in the counterexamples.

## Stubs left

- None.

## Gotchas

- `render` streams `#loading` bodies: the HTML has the fallback and the body comes in chunks. `open` appends the chunks before the loader starts.
- The first click of a page waits for the handler module to load, so a test must wait for the page (`settleTo`), not a fixed pause.
- A server render of a throwing `#try` body shows `Error: The page could not render this part`, not the message.
- BLK-08 now states the maintainer's rule for repeated keys (inventory updated). A first render shows a row per place on both paths (`shows a row per place of the list, also for a repeated key, and server and browser agree` passes). Updates break it (counterexample 5).
- `for.test.ts` waits on a `ver` counter that each apply increments, because two clicks sent before the first handler module loads both read the last input value.
- Effects do not run at resume or at the first browser render, only after a write. The offscreen model depends on that.
- The effect rule of `#offscreen` is derived from the code: a hide runs the cleanup, a show reruns the effect if it was live at the hide or a write came while hidden.
- `test/.output/property-blocks` holds the compiled pages; `afterAll` removes them.
- A timeout in a step is load, not a finding. The property timeout is one hour so `FC_RUNS=2000` fits.

## Proposed learnings

- Property tests that click handlers wait for the page to equal the model, then a short tail, and never use a fixed pause | the first handler load takes tens of ms | packages/brumate/test/property | no
- A machine takes only the commands whose result the code gets right, and each excluded step has an `it.fails` | keeps the suite green and the findings visible | packages/brumate/test/property | no

## Verification

- `pnpm --filter brumate test property/block-machines`: 8 files, 13 passed, 7 expected fail; 19 s (the first version took 9.5 s to 16 s by machine load).
- `FC_RUNS=2000`: 8 files, 13 passed, 7 expected fail; 488 s; no new counterexample.
- `oxlint` on the folder: 0 errors. `oxfmt` on the folder: formatted. `pnpm --filter brumate typecheck` (after `pnpm --filter brumate build`): pass. Root `pnpm format:check` pass. Root `pnpm lint` prints "ESLint output (JSON parse failed)" in the worktree (as in the property-harness outcome), so `oxlint` ran directly.
- No file under `packages/*/src` changed.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low. Tests only.
