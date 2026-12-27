# Outcome: invariants-compiler-stages

## Built

Property tests in `packages/brumate/test/property/compiler-stages/`, each with a one-line statement of the invariant and the CMP row it covers:

- `sources.ts`: `arbitrarySpec`, `printSpec(spec, { numOrder, functionOrder })`, `arbitrarySource`, `resolveModule`. Valid sources with props (and rest props), signals (numbers, text, lists), `$memo` and plain derived values, an async `$memo(load(a))`, functions, an effect, a module script, a reactive module, events (inline, function, module method), `$bind` on an input, on a child and as `ref=$bind(el)`, child components with and without children, `#template`, `#if` with `#else if` and `#else`, `#for` with index and `#else`, `#repeat` (with and without item, with `#else`), `#switch`/`#case`/`#default`, `#key`, `#portal`, `#head`, `#client` (with and without trigger, with `#else`), `#defer` (top level only), `#offscreen`, `#reveal`, `#loading` with and without a memo name, `#try`/`#catch`, a `$client` callback, a `$gate`, an async `'use server'` function called by a button, spreads, class objects and a `<style>`. Markup nests to depth 3. 1500 sampled sources compile with no error.
  - `$server` is not a function of brumate (`macros.ts` lists `$client` and `$gate`), so the server function is a `'use server'` function.
  - `#defer` stays at the top level because the compiler rejects it in markup that the browser renders (BRM152), and most nested places are such markup. It does not import the harness generator and the harness files are unchanged.
- `support.ts`: `compileGenerated`, `modulesOf`, `exportedNames`, `importsOf`, `helpersCalled` (value uses of `$$b.x`, found in the syntax tree, so the type `$$b.Raw` does not count), `compoundWrites`, `longTest`.
- `determinism.test.ts` (3 tests): CMP-01 byte-equal modules, table, CSS, warnings, component ID and maps on a second compile, also after another file compiled in between; CMP-02 shuffling the signal declarations and the function declarations keeps, by name and not by offset: the graph nodes, edges, live nodes and unread memos; for each scope ID its slot names, number of anchors and `needsId`; and the helper counts, the part count and the warnings. It does not compare the generated code text, whose slot indexes and handler numbers follow the order.
- `modules-agree.test.ts` (11 tests): CMP-03 each `$$b.x` and each named import from `brumate/client` is an export of `runtime/client.ts` (server: `runtime/server.ts`); CMP-04 each `?brumate-client&part=` import names a part and each imported name is exported by it; CMP-10 the entry re-exports the parts (except `shared`, which others import), each scope kind that a module creates is a scope of the plan, the anchors that the render module keeps are anchors that the server writes for the same kind, and each handler and update name in markup and in the `g` and `t` tables is exported by the entry or a part; CMP-11 the component ID is stable for a file name and differs between four names, and handler names are unique.
- `graph-plan.test.ts` (12 tests). Two are oracles from the generator spec: every `{name}` that the generator printed has a binding node whose site covers it, and for every signal (each has a button that writes it) every printed reader of a name that follows it (`$memo` chains, not plain `const`, which is computed once) is reachable from the signal's node. The other tests restate the bookkeeping of `graph.ts` and `plan.ts` and are labelled `(self-consistency)`: CMP-06 no cycle; CMP-05 an edge for each tracked read outside a function, live closed under edges (except unread memos), a signal that browser code writes is live; CMP-06 each live non-source node has client code; CMP-07 unread memos are not live and are read only by unread memos; CMP-09 scope IDs are unique, anchors of a scope are 0 to n-1 once each (a sole content shares its element's anchor), a scope with anchors or a component scope needs an ID, slots are distinct and belong to their scope; CMP-17 the edits of one `Patch` (spied on `replace` and `insert` during `compile`) never overlap.
- `rewrite.test.ts` (2 tests): CMP-23 no client module writes a signal by name with `+=`, `||=`, `??=`, `**=`, `++`, `--` (found in the syntax tree), in nested `#if` and `#for` blocks; CMP-19 the module script code is in the server module and in `part:shared` once, and nowhere else.
- `isolated.ts`, `compile-worker.ts`: `IsolatedCompiler` runs `compile` in a worker thread with a limit of 2 s per input. A compile that does not return ends the thread, gives `hang` and fails that run. A test with a limit of 1 ms checks the path. A worker needs Node to run TypeScript (`process.features.typescript`, Node 22.18 and later); before that the flag `--experimental-strip-types` is passed.
- `malformed.test.ts` (10 tests, 2 are `it.fails`): CMP-20 valid sources give output and no error; the only errors without a code that the other properties accept are oxc syntax errors, found by `isOxcMessage` (the start of the message is in no file of `src`, so oxc wrote it), so an uncoded message that the compiler wrote fails the test; mutated (delete, insert, swap, repeat, truncate), truncated, fragment, arbitrary and entity strings (`&#`, `&#x110000;`, `&amp`, `&#xD800;`, ...) give output or a `CompileError` or `BrumateError` with codes that are in `error-codes.json`, in under 2 s, never another exception; structural errors (`<`, `<p`, `{{`, unclosed `#if`, `</p>`, `<a b=>`, ...) give a `BRMnnn` code.
- `docs/roadmaps/brumate/nodes/invariants-inventory/inventory.md`: the `covered by` cell of CMP-01 to 07, 09, 10, 11, 17, 19, 20 and 23 names the test file.

No file under `packages/brumate/src` changed.

## Proof

Not a fix node. Counterexamples are pinned, not fixed.

## Deviations

- Rows not covered, with reasons (CMP-12 to CMP-16 are now `covered by compiler-runtime-oracle` in the inventory, a node that the orchestrator adds):
  - CMP-08, CMP-18, CMP-21, CMP-22 (they stay assigned to this node in the inventory, with no test): the inventory marks them `example`. They have fixed guards (`fixtures.test.ts`, `module-signals.test.ts`, `resume.test.ts`, `dedupe.test.ts`), and a statement about runtime behaviour (CMP-21, CMP-22) needs a DOM or the server runtime, which this node leaves out.
  - CMP-12 to CMP-16: each says the generated code keeps a runtime meaning (no stale value, promise handling, held-error order, load order, early compute). A stage-level property would only match code text. A real check needs an oracle that runs the page. Proposed as one fix node below.
  - CMP-11 covers the component ID and the handler names. It does not test `hideNames` (`f<hash>` IDs), which only the Vite plugin sets in builds.
  - CMP-17 covers the overlap of edits of one `Patch`. "Each emitter edits a range once" is the same check seen from the emitters.
- CMP-09 text: the inventory said `needsId` only for component scopes. The code sets it for every scope that has an anchor (`plan.ts` `anchor`). The inventory row now says so, and the property says what the code does: a scope with anchors, or a component scope, needs an ID.
- CMP-10 text: the server leaves out scopes of bodies it never renders, such as a `#loading` `#else` body, so the render module creates scope kinds that the server does not. The property says that each kind is a scope of the plan, and compares anchors only for kinds that both create.

## Counterexamples

One class, proposed as a fix node.

- id: `compile-script-syntax-codes`
- area: `packages/brumate/src/parser.ts`, `oxc.ts` (the error of an oxc syntax error), `error-catalog.ts`
- input: `<script>let a = </script>`. Also a damaged tag such as `script module>` (seed 20261209, shrunk by fast-check from the mutation property), which makes the script text an expression, and many more: `let b = $signal(2l(2);`, `export   export function`, `function bump() {\` `, `# a = a + 1`.
- expected: a `CompileError` or `BrumateError` whose message ends in a `[BRMnnn]` code from `error-catalog.ts`, as every other parse error does (`<` gives BRM014, `{{` gives BRM006).
- found: `BrumateError: Unexpected token (Generated.brm:1:17)` and other messages that come from oxc as they are ("Invalid Unicode escape sequence", "Missing initializer in const declaration", "Cannot assign to this expression", "Identifier expected. 'export' is a reserved word that cannot be used here.", and so on), with no code. Users cannot look them up, and the docs page of errors cannot list them.
- pinned by: `malformed.test.ts`, `it.fails('reports a BRMnnn code for each error of a mutated valid source')` and `it.fails('reports a BRMnnn code for a syntax error in a script')`. When the fix lands, change both to `it`.

Other proposed node (not a counterexample):

- id: `compiler-runtime-oracle`
- area: `codegen/scopes.ts`, `codegen/markup.ts`, `codegen/patch.ts`, `codegen/starts.ts`
- input: generated components with promise-valued memos, held errors and loads that read other loads (CMP-12 to CMP-16)
- expected: a property that renders the page on the server and resumes it, and compares the values with a model
- found: nothing yet; the rows have only snapshots (`fixtures.test.ts`). It reuses the page harness of `invariants-block-machines` (`harness.ts`, `prepare`/`open`), which is why it is not part of this node.

Observation, not filed: `} #else #if (a) {` after an `#if` body compiles with no error and prints the text `#else`. The syntax is `#else if`. The compiler accepts a stray `#else` as text. A diagnostic would help, but the docs may allow `#` in text, so the orchestrator decides.

## Stubs left

- None.

## Gotchas

- A mutation often damages a script, which reaches the oxc parser, so `it.fails` on the mutation property holds at both run counts. After the fix to `compile-script-syntax-codes` it fails and the test turns into `it`.
- The time limit per run (2 s) is enforced by a worker thread, so a real loop fails one run. `longTest` (10 minutes) stays as the limit of a whole test. No hang was found in 3000 runs of each malformed property.
- Running `pnpm vitest run test/property/compiler-stages` with `FC_RUNS=2000` takes a few minutes (the default takes 6 seconds). The properties compile 2 to 4 sources per case.
- `compileGenerated` uses the path `/app/<name>`. `resolveModule` serves only `./counter.brm.ts`. A new generator form that imports another module needs a branch there.
- The `Patch` property spies on `Patch.prototype.replace` and `insert` and restores them in `finally`. A new edit method on `Patch` (like `appendArgument`, which calls `insert`) that does not go through these two methods is not seen.
- `oxlint` reports warnings (`no-map-spread`, `no-accumulating-spread`) in `sources.ts`, as it does for `support/source.ts`. There is no error.

## Proposed learnings

- A property over compiler output should read names from the syntax tree, not from regexes | `<!--/b-->` inside a template string matched `b--` as a decrement, and `$$b.Raw` as a helper | packages/brumate/test/property | no
- Compare stage outputs only for what both sides produce | the server renders no `#loading` fallback, so a scope kind of the render module has no server twin | packages/brumate/test/property/compiler-stages | no

## Verification

- `pnpm --filter brumate test property/compiler-stages` (default 100 runs, seed 20261209): 5 files, 36 passed, 2 expected fail, 6 s.
- `FC_RUNS=2000 pnpm --filter brumate test property/compiler-stages`: 5 files, 36 passed, 2 expected fail, 145 s.
- `pnpm exec oxfmt --check packages/brumate/test/property/compiler-stages`: pass. `docs/roadmaps/.../inventory.md` formatted with oxfmt.
- `pnpm exec oxlint packages/brumate/test/property/compiler-stages`: 0 errors (warnings in `sources.ts` only, as in the harness).
- `pnpm --filter brumate build`, then `pnpm --filter brumate typecheck`: pass.
- Root `pnpm lint` and `pnpm typecheck` were not run (root lint fails to parse in worktrees, root typecheck was SIGKILLed in the harness node).

## Size

- Estimated M, actual M. The generator and the wrong first versions of CMP-09 and CMP-10 took more time than the properties.
- Risk estimated low, measured low. The tests read the compiler and change nothing in `src`.
