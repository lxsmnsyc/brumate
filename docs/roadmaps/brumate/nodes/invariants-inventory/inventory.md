# Inventory of implicit invariants

Written on 2026-12-09 from the code at `release/0.11` (44631b18). One row is one statement that the code relies on and that a test can falsify. Line numbers point at the declaration or the comment that states the rule, and drift as files change; the function name is the stable key.

Columns:

- id: area prefix and number. Prefixes: ORD update order, SCP scope lifetimes, RES resume round trip, STR server streaming, BLK block machines, TPL template markers, CMP compiler stages, MOD signal model. Rows with the prefixes REQ, STO, NAV and SVC belong to no child yet (see "Gaps").
- check: `property` (fast-check over generated input), `model` (command sequences against a state machine), `exhaustive` (bounded enumeration), `example` (a fixed test is enough), `proof` (argument in `model.md`).
- covered by: the child node of the story `invariants`. `proposed:` marks a child that does not exist yet.
- existing guard: tests in `packages/brumate/test/` that already check some of the statement. "none" means no test found by name or by reading.

## Update order and memos (client runtime)

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| ORD-01 | Updates of a pass run by depth of scope, shallowest first. At one depth memos run by rank (declaration order, after the memos they read), then bindings as one round. After each step the scan restarts from depth 0. | `runtime/client/updates.ts` `pass` (816), `drain` (1010) | order | property | invariants-update-order | `client-order.test.ts` (examples) |
| ORD-02 | A memo reads only settled dependencies: `get` computes the waiting memos of the scope before it returns a slot, so a read in a handler or a memo sees every write of the pass so far. | `updates.ts` `get` (45), `settle` (875), `flush` (894) | order | property | invariants-update-order | `client-order.test.ts`, `batch.test.ts` |
| ORD-03 | Each update runs at most once per pass for one scope and name: `queue` keys by `scopeId:name` and a repeat joins the pending entry. | `updates.ts` `queue` (923), `Level` (798) | order | property | invariants-update-order | none by count |
| ORD-04 | A memo, after a pass, equals a from-scratch evaluation of its function on the current state (no stale value, no extra run that changes the result). | `updates.ts` `memo` (604) | order | property | invariants-update-order | none |
| ORD-05 | A diamond (one source, two memos, one reader of both) never shows the reader a mix of old and new values. | `updates.ts` `drain` (1010); proposal #152; #546 | order | property, exhaustive | invariants-update-order, invariants-signal-model | `client-order.test.ts` (one diamond) |
| ORD-06 | Writes inside one `pass` (a handler, a `$bind` write, `search.ts` writes) update the page once: the writes join the same level tables. | `updates.ts` `set` (125), `pass` (816) | order | property | invariants-update-order | `batch.test.ts` |
| ORD-07 | Effects run after every memo and binding of the pass, deepest scope first, in the order they were first scheduled. | `updates.ts` `pass` (816, the `levels.reverse()` loop), `flushEffects` (1058) | order | property | invariants-update-order | `client-order.test.ts` |
| ORD-08 | An effect runs once per pass however many of its dependencies changed. | `updates.ts` `pendingEffects` map (786), `flushEffects` (1058) | order | property | invariants-update-order | none by count |
| ORD-09 | The cleanup of the previous run of an effect runs before the next run, and exactly once per run. | `updates.ts` `effect` (1091) | order | property | invariants-update-order | `async-effects.test.ts` (async only) |
| ORD-10 | A write inside an effect schedules effects that run after the current ones, in a new pass, and a loop of more than 1000 effect rounds or 10000 binding rounds fails with BRM187 instead of hanging. | `updates.ts` `flushEffects` (1058), `drain` (1010) | order | example | invariants-update-order | `update-depth` tests (look for BRM187 in `error-codes.json`) |
| ORD-11 | An update of a scope that left the page in the pass does not run (`scopes.get(id) === target`), and a failed pass runs nothing more until the next pass. | `updates.ts` `queue` (923, `later`) | order | model | invariants-scope-lifetimes | none |
| ORD-12 | A write to a component whose code has not loaded waits for its code and the code above it, and the writes that wait in one pass run as one pass. Effects wait for them, so no effect sees a half updated page. | `updates.ts` `trigger` (691) | order | example | invariants-update-order | `async-effects.test.ts`, `resume.test.ts` (loads) |
| ORD-13 | A cross-component write (`$bind`, a prop write into a parent) changes both slots in one pass, so memos of both components read both new values. | `updates.ts` `set` (125) | order | property | invariants-update-order | `client-order.test.ts` (glitch, marked `it.fails` in 2026-11 notes) |
| ORD-14 | Calls of function props and setters start in the order they were made even when their code loads in parallel. | `references.ts` (131), `handlers.ts` (234) | order | property | invariants-update-order | `call-now.test.ts` |
| ORD-15 | A handler (or a function prop call) that returns false from `callNow` ran nothing; one that returns true ran its writes as one pass before it returned. | `references.ts` (75) | order | example | invariants-update-order | `call-now.test.ts` |
| ORD-16 | An async effect counts as running only up to its first `await`, so a write in its synchronous part does not rerun it, and a read after an `await` fails with its own message. | `async-effect.ts` (54, 124) | order | example | invariants-update-order | `async-effects.test.ts` |
| ORD-17 | A cleanup of an async effect never waits. A pending run cleans up when it settles; an idle one cleans up at once. | `async-effect.ts` (77) | order | example | invariants-update-order | `async-effects.test.ts` |
| ORD-18 | A spread prop update sets a key the spread passed before and no longer has to `undefined`, and props after the spread win. | `props.ts` `spreadProps` (17) | order | property | invariants-update-order | none |
| ORD-19 | `$gate` keeps the old value when the guard returns false, and the write skips; the first value and the value after a held error always pass. | `updates.ts` `gate` (657) | order | property | invariants-update-order | `module-signals.test.ts` (partial) |
| ORD-20 | A memo that throws holds the error as its value, and its readers throw it. A memo that read a loading value stays pending and computes again when the value arrives. | `updates.ts` `memo` (604), `hold` (101) | order | property | invariants-update-order | `async-effects.test.ts`, `pending-read.test.ts` |
| ORD-21 | Only the latest load of an async memo writes its value (`loads.get(key) === load`); a stream stops when a newer load starts. | `updates.ts` `asyncMemo` (383) | order | model | invariants-block-machines | `async-effects.test.ts` (partial) |
| ORD-22 | Reading a slot that the scope has not reached throws `NotReady` instead of returning `undefined`. | `updates.ts` `get` (45) | order | example | invariants-update-order | `pending-read.test.ts` |
| ORD-23 | Memo ranks (the number in `m<rank>`) follow declaration order after the memos they read, so a lower rank never reads a higher one. | `codegen/client.ts` (1187), `updates.ts` `Level` (798) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` (snapshots) |
| ORD-24 | The depth of a scope is one more than the deeper of the scope where it renders and its parent, so children a provider inserts run after the provider. | `updates.ts` `getDepth` (978) | order | property | invariants-update-order | none |
| ORD-25 | A batched write (`batch`) gives the same final state as the same writes without it, and reads inside a batch see the writes made so far. | `runtime/batch.ts` (1), `updates.ts` `pass` (816) | order | property, exhaustive | invariants-signal-model | `batch.test.ts` |

## Scope lifetimes

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| SCP-01 | `destroy` removes a scope with its children, owned components and portal range, runs every cleanup once, and is idempotent (`scopes.get(id) === scope`). | `runtime/client/scopes.ts` `destroy` (60) | scopes | model | invariants-scope-lifetimes | none |
| SCP-02 | After `removeScope`, nothing keyed by the scope id stays in `memoControllers`, `timers`, `loads`, `loadingSlots`, `guesses`, `scopes`, `hiding.bodies`; the scope is marked `gone` and out of its parent and owner sets. | `scopes.ts` `removeScope` (94) | scopes | property | invariants-scope-lifetimes | none |
| SCP-03 | A load that settles after its scope went writes nothing (`scope.gone`, `loads` entry removed). | `scopes.ts` (94), `state.ts` `Scope.gone` (61) | scopes | model | invariants-scope-lifetimes | `async-effects.test.ts` (partial) |
| SCP-04 | Cleanups of one scope run in a stable order, and a child scope is destroyed before its parent. | `scopes.ts` `destroy` (60) | scopes | model | invariants-scope-lifetimes | none |
| SCP-05 | A closed block destroys the components it rendered (also those whose owner is the block scope) and the children a component inserted there; a scope that holds the block keeps its markers. | `scopes.ts` `removeBlock` (138), `destroyNodes` (153), `disposeKinds` (193) | scopes | model | invariants-scope-lifetimes | `resume.test.ts` (blocks) |
| SCP-06 | A reopened block makes fresh scopes, whoever rendered the page (server or browser). | `branches.ts` `branch` (19); decision "Svelte/Solid semantics" | scopes | model | invariants-scope-lifetimes | `resume.test.ts` |
| SCP-07 | Client scope IDs are negative and increase from -1, so they never equal an ID of a later server record. `resetIds` restarts them for a new page. | `scopes.ts` (27), `resume.ts` `leavePage` (446) | scopes | property | invariants-scope-lifetimes | `scope-ids.test.ts` (server side only) |
| SCP-08 | No two live scopes share an ID in the `scopes` map, and every scope in `scopes` has its parent and owner in the map or none. | `state.ts` `scopes` (168), `resume.ts` `addScopes` (195) | scopes | property | invariants-scope-lifetimes | `scope-ids.test.ts` |
| SCP-09 | `treeChanges` increases on every change of the scope tree, so a cached list of descendants is never used after a change. | `scopes.ts` (43), `removeScope` (94) | scopes | property | invariants-scope-lifetimes | none |
| SCP-10 | `children` render in the scope where they are inserted, so contexts read there; a component that passes children on holds them where they are finally inserted. | `scopes.ts` `findHolder` (205), `inPlace` (225), `children.ts` (264, 344) | scopes | example | invariants-scope-lifetimes | `resume.test.ts` (children) |
| SCP-11 | An insert that runs before the code of its children has loaded holds its place, and the children render there once both are ready, not twice. | `children.ts` (289), `childrenReady` (344) | scopes | model | invariants-scope-lifetimes | none |
| SCP-12 | A context value is read once by a reader, and a reader sees the provider nearest in the scope tree (also through children inserted elsewhere). | `context.ts` (43, 135) | scopes | property | invariants-scope-lifetimes | `stores/` tests |
| SCP-13 | Context repair from `z` sources runs in one pass and never calls `set` at resume. | `context.ts` (195, 215) | scopes | example | invariants-scope-lifetimes | `same-data.test.ts` |
| SCP-14 | The promise props of a component stay promises in the child, and `setSlots` takes them once the scope is in the page. | `components.ts` (244), `state.ts` `Scope` (93-96) | scopes | example | invariants-scope-lifetimes | `resume.test.ts` (promise props) |
| SCP-15 | A component rendered by the browser loads its code as page components do, and its owner is the scope that rendered it (`setOwner`). | `scopes.ts` `createScope` (263), `setOwner` (312) | scopes | example | invariants-scope-lifetimes | none |
| SCP-16 | Hidden `#offscreen` bodies keep their scopes, pause effects and `$client` callbacks, and run them again when the body shows. | `branches.ts` `offscreen` (231), `createHiding` (408) | scopes | model | invariants-block-machines | `resume.test.ts` (offscreen) |
| SCP-17 | Leaving a page runs the cleanups of its scopes once, empties `scopes`, `comments`, `elements`, and keeps loaded modules. | `resume.ts` `leavePage` (446), `dispose` (306) | scopes | property | invariants-scope-lifetimes | `navigate.test.ts` (partial) |
| SCP-18 | `leaveRoutes`/`removeRoot` drop only the scopes of the replaced routes. | `resume.ts` (329, 340) | scopes | property | invariants-scope-lifetimes | `navigate.test.ts` |
| SCP-19 | The nodes a template clone marks are in `templateNodes` while the clone is in the page, and the entry goes when the node goes. | `state.ts` `templateNodes` (172) | scopes | property | invariants-scope-lifetimes | `clone-bodies.test.ts` |
| SCP-20 | The errors of a closed scope are not shown: a closed block has no `#catch` to show them. | `waits.ts` `failOnce` (217), `errors.ts` (129) | scopes | model | invariants-block-machines | none |

## Resume round trip (page state)

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| RES-01 | The state the server writes decodes in the browser to a value equal to the input for every type the format supports (number incl. `-0` and `NaN`, bigint, string, Date, Map, Set, URL, nested, cyclic, sparse). | `runtime/server.ts` `serializeState` (2785), `runtime/serial.ts`, `resume.ts` `readRecord` (104) | resume | property | invariants-resume-roundtrip | `serial-entry.test.ts`, `seroval-validate.test.ts`, `differential/data.ts` |
| RES-02 | Shared references in the state stay shared after decode (the dedupe invariant). | `server.ts` `packState` (2635), `groupSource` (2605) | resume | property | invariants-resume-roundtrip | `state-dedupe.test.ts` |
| RES-03 | The state script never contains `</script>`, `<!--` or an unescaped `<`, whatever the strings in it. | `server.ts` `scriptJSON` (2505), `stateScript` (2899, comment at 2904) | resume | property | invariants-resume-roundtrip | none for generated strings |
| RES-04 | `visitOrdered` gives scopes in the order of the keys of an object (number IDs ascending, then strings in creation order) however the render made them. | `server.ts` `visitOrdered` (2568), `toStateMap` (2551) | resume | property | invariants-resume-roundtrip | none |
| RES-05 | Unpacking grouped records gives one record per scope, and a taken item that is a slot of another record lands in the right slot after every record is read. | `resume.ts` `unpackState` (139) | resume | property | invariants-resume-roundtrip | `state-dedupe.test.ts` |
| RES-06 | Resuming the HTML gives the same scopes, slots and DOM as rendering in the browser from the same props. | `resume.ts` `init` (538), `addScopes` (195) | resume | property | invariants-resume-roundtrip | `differential/` (table) |
| RES-07 | After resume, the same event sequence gives the same DOM from a resumed page and a browser rendered one. | `resume.ts`, `updates.ts` | resume | property | invariants-resume-roundtrip | `differential/` (table) |
| RES-08 | `refresh` after a record that arrives with writes pending updates the scopes it added, runs no effects, and skips memos only for a held body. | `runtime/client/insert.ts` `refresh` (26) | resume | property | invariants-resume-roundtrip | `resume.test.ts` |
| RES-09 | A field the user edited before the code loaded keeps its value after resume (`readFields`, `defaultValue` of the markup). | `resume.ts` `readFields` (522), `typedInto` (488) | resume | example | invariants-resume-roundtrip | `early-input.test.ts` |
| RES-10 | A guess (`$optimistic`) stays while its source has not changed, also when a streamed value arrives for the same source. | `guesses.ts` `sameSource` (13), `updates.ts` `memo` (604) | resume | model | proposed: invariants-stores-and-guesses | none |
| RES-11 | The page state version of the server and the reader agree: a change of the format touches `resume.ts` and `website/docs/page-format.md` together. | `resume.ts` (68-80), `website/docs/page-format.md` | resume | example | invariants-resume-roundtrip | `shared.test.ts` |
| RES-12 | A `#catch` or failure record (`b-catch`, `b-fail`) replaces the right `#try` or boundary and nothing else. | `resume.ts` `readRecord` (104) | resume | model | invariants-block-machines | `server-on-error/` |

## Server rendering and streaming

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| STR-01 | A `#loading` or `#defer` body is numbered after its boundary ID (`5.0`), so a second render numbers the page the same whatever the order data arrives in. | `server.ts` `spaceId` (409), `madeAfter` (417); decisions.md line 106 | stream | property | invariants-server-streaming | `order.test.ts` (examples) |
| STR-02 | A streamed page, after its swap scripts run, equals the in-order render (`inOrder`) in DOM and state records. | `server.ts` `render` (3260), `rendersInOrder` (3677), `inlineBodies` (3729) | stream | property | invariants-server-streaming | `order.test.ts` |
| STR-03 | A memo computes at most once per request, on its first read, and a memo nothing reads never computes. | `server.ts` `memo` (1770), `read` (1780) | stream | property | invariants-server-streaming | `order.test.ts` (partial) |
| STR-04 | A read of a loading memo throws `NotReady` with its load; a memo that read it stays unread and computes again after the load settles. | `server.ts` `NotReady` (1746), `read` (1780) | stream | property | invariants-server-streaming | `order.test.ts` |
| STR-05 | An error or abort in one `#loading` body does not change the markup, IDs or state of the others. | `server.ts` `Context.restore` (1060), `drop` (1074) | stream | property | invariants-server-streaming | `server-on-error/` |
| STR-06 | A `#try` body that throws leaves no scope record: `restore` forgets the scopes the body made, except those of `#loading` contexts. | `server.ts` `restore`, `drop` (1060-1100) | stream | property | invariants-server-streaming | `render.test.ts` (partial) |
| STR-07 | Every body is ready before any is sent in the in-order render. | `server.ts` (317) | stream | example | invariants-server-streaming | `order.test.ts` |
| STR-08 | The first render sends complete HTML (closing tags included) and streamed bodies go after it; `balanced` is true for the shell. | `server.ts` `balanced` (485), `firstRender` (3842) | stream | property | invariants-server-streaming | none |
| STR-09 | The `#defer` request names a boundary and an anchor; the second render finds the same boundary or the server answers 409. | `server.ts` `deferTarget` (4728), decisions.md lines 105-109 | stream | property | invariants-server-streaming | `project-defer.test.ts` (compile side) |
| STR-10 | A reader that runs no scripts gets bodies rendered in place, with the same state records as a streamed page. | `server.ts` (1640, 3677) | stream | property | invariants-server-streaming | `order.test.ts` |
| STR-11 | The block IDs of `#if`, `#for`, `#try` bodies do not shift the IDs of markup after them when the second render takes another branch. | decisions.md line 107, `server.ts` `Context` (573) | stream | property | invariants-server-streaming | `scope-ids.test.ts` |
| STR-12 | A server memo and the browser memo agree on the same inputs (the value the server sends is the value the browser would compute). | `server.ts` `memo` (1770), `updates.ts` `memo` (604), `context.ts` (150) | stream | property | invariants-update-order | `differential/` |
| STR-13 | A request that is aborted sends no more bodies and starts no new work. | decisions.md line 50, `server.ts` `partsStream` (3909) | stream | example | invariants-server-streaming | none |
| STR-14 | A rejected `#loading` body with a `#try` around it sends `b-catch`, without one `b-fail`, and never both. | `server.ts` (3272, 3513), `failScript` (2978) | stream | model | invariants-server-streaming | `server-on-error/` |

## Block state machines

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| BLK-01 | `#if`/`#switch`: the DOM between the markers shows exactly the body of the current index, or nothing for -1, after any toggle sequence. | `branches.ts` `branch` (19) | blocks | model | invariants-block-machines | `resume.test.ts` |
| BLK-02 | `#key` renders its body again on every value change and never on an equal value. | `branches.ts` `rekey` (62) | blocks | model | invariants-block-machines | none |
| BLK-03 | A dynamic tag keeps its element on the first update when the tag is the same; a component in the tag keeps its scope when the block holds the same component. | `branches.ts` `retag` (112, 133) | blocks | model | invariants-block-machines | none |
| BLK-04 | `#try`: the `#catch` body shows once for the first error of a body, a later error of the same body does not replace it, and `reset` renders the body again. | `branches.ts` `reset` (153), `errors.ts` (129), `waits.ts` `attempt` (107) | blocks | model | invariants-block-machines | `server-on-error/`, `resume.test.ts` |
| BLK-05 | `#client`: the fallback stays until the body is ready, then is replaced once. | `branches.ts` `fill` (191) | blocks | model | invariants-block-machines | none |
| BLK-06 | `#offscreen`: states shown, hidden and not rendered are the only ones, and a hidden body restores the exact `display` and text it had. | `branches.ts` `offscreen` (231), `Saved` (352) | blocks | model | invariants-block-machines | `resume.test.ts` |
| BLK-07 | `#loading (memo)` header: the body hides and the fallback shows while a named memo is pending, the body shows again after, and a body that has not shown has no markers. | `branches.ts` `held` (292) | blocks | model | invariants-block-machines | `resume.test.ts` |
| BLK-08 | `#for`: after any update the DOM order equals the new list order, the keys are unique (a repeated key keeps its item once), kept items move only if outside the longest kept run. | `lists.ts` `list` (35), `markInPlace` (454) | blocks | model | invariants-block-machines | `resume.test.ts` |
| BLK-09 | `#for`: removing and re-adding the same key makes a fresh scope; an item that stays keeps its scope and nodes. | `lists.ts` `list` (35, 151) | blocks | model | invariants-block-machines | none |
| BLK-10 | `#for` fallback: it shows when the list is empty and the items stay until the fallback is ready; a windowed list with no item in view does not show it. | `lists.ts` (112-124) | blocks | model | invariants-block-machines | none |
| BLK-11 | Windowed list: the rendered items are those in view plus a margin, parked items keep scopes and nodes while in the list, and leave for good when removed. | `lists.ts` `windowList` (310), `Parking` (436) | blocks | model | invariants-block-machines | e2e only |
| BLK-12 | A boundary counts its waits, `done` runs once when the count reaches 0, and a wait that ends after the block closed does not run. | `waits.ts` `join` (155), `leave` (200), `until` (173), `gone` (164) | blocks | model | invariants-block-machines | none |
| BLK-13 | A superseded wait does not apply: the latest value of a place wins (`fillValue` keeps the latest by key). | `waits.ts` `fillValue` (287) | blocks | model | invariants-block-machines | none |
| BLK-14 | `give` runs the updates of a body that missed writes while it was held, so a body never enters the page stale. | `waits.ts` `give` (82), `bound` (64) | blocks | model | invariants-block-machines | none |
| BLK-15 | A rejection ends a wait once per error and scope (`failOnce`), then counts down or runs the boundary's `f`. | `waits.ts` `failOnce` (216), `fault` (207) | blocks | model | invariants-block-machines | none |
| BLK-16 | Code of a component loads once, and handlers start in the order of their events. | `code.ts` (44, 75), `handlers.ts` (234) | blocks | property | invariants-update-order | none |
| BLK-17 | `#await` and awaited memos start their loads where their inputs are ready, and a throw becomes a rejected promise handled once. | `waits.ts` (512, 530), `codegen/starts.ts` (18) | blocks | model | invariants-block-machines | `async-effects.test.ts` |

## Template markers and walks

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| TPL-01 | The walk of a cloned template (`encodeWalk`) reaches exactly the marked nodes of `parseTemplate`, in markup order, one path per node. | `runtime/client/templates.ts` `parseTemplate` (37), `encodeWalk` (94), `clone` (149) | markers | property | invariants-template-markers | `template.test.ts`, `clone-bodies.test.ts` |
| TPL-02 | The browser HTML parser keeps every marker comment and text anchor of a template where the compiler put it (no merged text nodes, no implied `<tbody>`, no moved comment). | `codegen/template.ts` `clonedTemplate` (386), `templates.ts` (1) | markers | property | invariants-template-markers | none (happy-dom differs from Chrome) |
| TPL-03 | A cloned render, the server HTML parsed by the browser and a resumed render give the same DOM for the same markup. | `codegen/template.ts` (386), `codegen/markup.ts` | markers | property | invariants-template-markers | `differential/` (table) |
| TPL-04 | Each anchor path resolves to one node of the kind the compiler meant (element, text start comment, block start comment). | `templates.ts` `keep` (192), `keepText` (213), `keepMarkers` (255) | markers | property | invariants-template-markers | `clone-bodies.test.ts` |
| TPL-05 | Markers match `MARKER` (`/^[btilP]-?\d/`) and `findComment`/`findElement` return the node of the scope and anchor asked for, also after `MutationObserver` indexing. | `blocks.ts` `MARKER` (31), `indexMarkers` (66), `observeMarkers` (18) | markers | property | invariants-template-markers | `range-end.test.ts` |
| TPL-06 | Every block start marker has a matching end marker at the same depth, and `rangeEnd` finds it with nested blocks. | `blocks.ts` (`rangeEnd`), `templates.ts` `markBlock` (301) | markers | property | invariants-template-markers | `range-end.test.ts` |
| TPL-07 | Text inserts write only when the value differs (same text again changes nothing, as a write notifies observers). | `inserts.ts` (94, 176, 320) | markers | property | invariants-template-markers | none |
| TPL-08 | A template insert called again with new arguments updates in place; two templates of one component at one insert are told apart by scope. | `inserts.ts` (117, 231, 241) | markers | example | invariants-template-markers | `clone-bodies.test.ts` |
| TPL-09 | Inserted HTML goes in once and indexes its markers once; markers of others inserted first lose to the new ones. | `insert.ts` `insert` (125, 141, 172) | markers | property | invariants-template-markers | none |
| TPL-10 | `raw text` elements and void elements never get child markers, and `<table>`-like parents get markers only where the parser keeps them. | `codegen/template.ts`, `codegen/markup.ts` | markers | property | invariants-template-markers | `raw-text.test.ts`, `template.test.ts` |
| TPL-11 | A body that fills nested blocks clones only if every nested block can be filled (`fillBranch`, `fillList`); otherwise it renders HTML again inline. | `codegen/client.ts` (1963), `codegen/render.ts` (401), `templates.ts` `fillBranch` (309), `fillList` (325) | markers | property | invariants-template-markers | `clone-bodies.test.ts` |
| TPL-12 | Indexes drop nodes that left the page (`sweepIndexes`) and never hold a node that is still in the page twice. | `blocks.ts` (93), `scopes.ts` `destroy` (60) | scopes | property | invariants-scope-lifetimes | none |
| TPL-13 | The top node of a clone may name no scope; `templateNodes` finds the scope for a replace. | `scopes.ts` `destroyNodes` (172), `state.ts` (172) | markers | example | invariants-template-markers | `clone-bodies.test.ts` |
| TPL-14 | `<title>` elements of markup keep `document.title` in step, and the head gets a `<title>` of its own first so a markup title keeps its text. | `titles.ts` `setTitle` (13) | markers | example | invariants-template-markers | `head-rerun.test.ts` (partial) |

## Compiler stages

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| CMP-01 | `compile` twice on the same source gives byte-equal server, client and render modules. | `compile.ts`, all stages | compiler | property | invariants-compiler-stages | `fixtures.test.ts` (examples) |
| CMP-02 | Output does not depend on the order of independent declarations (except where the order is the memo rank). | `analyze.ts`, `plan.ts` | compiler | property | invariants-compiler-stages | none |
| CMP-03 | Every helper that client parts import from `$$b` is an export of the runtime, so tree-shaking never drops a used helper. | `codegen/client.ts` (293), `runtime/client.ts` | compiler | property | invariants-compiler-stages | `runtime-helpers.test.ts`, `shared-part-imports.test.ts` |
| CMP-04 | Every `?brumate-client&part=` import resolves to a part the plan wrote. | `codegen/client.ts`, `plan.ts` `clientState` (332) | compiler | property | invariants-compiler-stages | `shared-part-imports.test.ts` |
| CMP-05 | Every read of a signal in markup is a site in the graph, and a write marks every reader reachable. | `graph.ts` `buildGraph` (633), `isReadIn` (62) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-06 | The graph is acyclic over memo reads, and its client roots cover every live node. | `graph.ts` `buildGraph` (633), `findUnread` (73) | compiler | property | invariants-compiler-stages | `unread.test.ts` |
| CMP-07 | An unread memo is never live in the browser (it never changes there), and a memo that is read stays live. | `graph.ts` `findUnread` (73), (871) | compiler | property | invariants-compiler-stages | `unread.test.ts` |
| CMP-08 | A context value is read once; what a function in it reads is read when the function runs. | `graph.ts` (696, 836), `codegen/client.ts` (1255) | compiler | example | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-09 | The plan gives each scope one kind ID, each anchor one index in its scope, and `needsId` only to component scopes. | `plan.ts` `createPlan` (451, 478) | compiler | property | invariants-compiler-stages | `scope-ids.test.ts` |
| CMP-10 | The server, client and render modules of one file agree on scope kinds, anchors, slot indexes and part names. | `plan.ts`, `codegen/scopes.ts` `slotIndex` (108) | compiler | property | invariants-compiler-stages | `differential*.test.ts` |
| CMP-11 | `functionId` and `hash` are stable for a given owner and name and differ for different ones within a build. | `plan.ts` `functionId` (290), `hash` (300) | compiler | property | invariants-compiler-stages | none |
| CMP-12 | A spread that never changes, or a condition that never changes, is read in the browser when a sibling changes (no stale value). | `plan.ts` (391, 404) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-13 | A value that can be a promise is written once it settles, and the latest wins; a value that cannot is written at once. | `codegen/scopes.ts` `mayBePromise` (372), `codegen/primitive.ts`, `codegen/markup.ts` (138-170) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-14 | A memo that always reads (primitive plain value) is never a promise and is safe to compute early; computing early never throws where the render would not. | `codegen/scopes.ts` `readsPlain` (536), `codegen/primitive.ts` | compiler | property | invariants-compiler-stages | none |
| CMP-15 | A held-error rewrite (`patch.ts`) keeps the first error first: nothing that always runs throws before the earlier one. | `codegen/patch.ts` (257, 328) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-16 | A load of awaited memos starts after the last statement that declares or can change a name it reads, and after the loads it reads. | `codegen/starts.ts` (18), `codegen/markup.ts` (1181) | compiler | property | invariants-compiler-stages | `fixtures.test.ts` |
| CMP-17 | Edits of one `Patch` do not overlap, and each emitter of a file edits a range once. | `codegen/patch.ts` (1), `codegen/markup.ts` (574) | compiler | property | invariants-compiler-stages | none |
| CMP-18 | The guard of a `$gate` runs in the same part as its value. | `codegen/client.ts` (505) | compiler | example | invariants-compiler-stages | `module-signals.test.ts` |
| CMP-19 | The module script of a component runs once, in the shared part of the client entry. | `codegen/render.ts` (241) | compiler | example | invariants-compiler-stages | none |
| CMP-20 | `compile` never throws on valid generated source, and reports a `BRMnnn` code for an invalid one; each code is in `error-catalog.ts` and `test/error-codes.json`. | `compile.ts`, `error-catalog.ts` | compiler | property | invariants-compiler-stages | `error-codes.json` check |
| CMP-21 | A `#loading (memo)` fallback in the browser never renders its body; the body is not in the page before the header settles. | `codegen/client.ts` (1821) | compiler | example | invariants-compiler-stages | `resume.test.ts` |
| CMP-22 | Calls in a page render with equal arguments share a result on the server. | `codegen/server.ts` (156) | compiler | example | invariants-compiler-stages | `dedupe.test.ts` |
| CMP-23 | Rewriting a compound assignment (`+=`, `??=`, `++`) keeps its meaning, also on a slot read through a scope path. | `codegen/rewrite.ts` (`COMPOUND`), `codegen/scopes.ts` `scopePath` (25) | compiler | property | invariants-compiler-stages | `codegen.test.ts` |

## Signal model (static graph)

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| MOD-01 | For every DAG up to the bound and every write sequence, each memo and effect runs after all its dependencies settled in the pass (glitch-free). | `updates.ts` `drain` (1010); #152 | model | exhaustive | invariants-signal-model | none |
| MOD-02 | Each node runs at most once per pass. | `updates.ts` `queue` (923) | model | exhaustive | invariants-signal-model | none |
| MOD-03 | A pass terminates for any DAG (no loop without a write inside an effect). | `updates.ts` `drain` (1010), `flushEffects` (1058) | model | exhaustive, proof | invariants-signal-model | BRM187 loop test |
| MOD-04 | The final state after a batch is the same for any order of the independent writes in it. | `updates.ts` `pass` (816) | model | exhaustive | invariants-signal-model | none |
| MOD-05 | The runtime run counts and order equal the model on each enumerated graph. | `updates.ts`, `codegen/client.ts` | model | exhaustive | invariants-signal-model | none |
| MOD-06 | A write of an equal value (`Object.is`) runs no reader. | `updates.ts` `memo` (604), `set` (125) | model | exhaustive | invariants-signal-model | `batch.test.ts` (partial) |

## Gaps: invariants no child covers

These rows have no covering child. Each names a proposed new child, which the orchestrator may add.

| id | statement | source | area | check | covered by | existing guard |
| --- | --- | --- | --- | --- | --- | --- |
| REQ-01 | A cross-site request (cookie bearing POST, call or form) is refused, unless its origin is listed; a request with no `Origin` is judged by `Sec-Fetch-Site`. | `runtime/server.ts` `isCrossSite` (4299) | request | property | proposed: invariants-request-handling | `request.test.ts` |
| REQ-02 | A kept (cached) page never holds the nonce of the request that made it, in the body or in any header except `set-cookie`. | `server.ts` `keepPage` (4545, 4573) | request | property | proposed: invariants-request-handling | `page-cache-nonce.test.ts` |
| REQ-03 | A skewed request (build ID differs) is answered with the skew answer, never run against the new code. | `server.ts` `isSkewed` (4101), `skewAnswer` (4129) | request | example | proposed: invariants-request-handling | `skew.test.ts` |
| REQ-04 | A route answer never sets two different statuses, and an error answer never leaks the message of an unsafe error (`safeError`). | `server.ts` `safeError` (4028), `errorAnswer` (3963) | request | property | proposed: invariants-request-handling | `request.test.ts`, `server-on-error/` |
| STO-01 | The readers of a store hear one value per send, in one pass, and a listener added during a send runs after those of the source. | `runtime/store.ts` (263), `runtime/client/updates.ts` (`Symbol.for('brumate.pass')`) | stores | model | proposed: invariants-stores-and-guesses | `stores/` tests |
| STO-02 | A store of a provider keeps its identity while its value changes, and the page state sends only the value. | `store.ts` (1-3) | stores | property | proposed: invariants-stores-and-guesses | `stores/` tests |
| STO-03 | `$optimistic` puts back the source value when the server call ends, whichever call ends first. | `guesses.ts` `guess` (42), `track` (56), `resetGuesses` (71) | stores | model | proposed: invariants-stores-and-guesses | none |
| STO-04 | `$searchParam` follows the URL: the signal takes the URL value on load, one write is one URL change, and signals of other components on the same parameter take the value too. | `runtime/client/search.ts` (47-49, 99, 173) | stores | model | proposed: invariants-stores-and-guesses | `search-params.test.ts` |
| NAV-01 | Client navigation keeps the layouts that stay the same, replaces only the routes that differ, and a newer visit that took over is not undone by an older one. | `runtime/navigate.ts` (134, 951, 959) | navigation | model | proposed: invariants-navigation | `navigate.test.ts` |
| NAV-02 | Head elements compare equal by URL (stylesheets) or component (inline style), not by markup, so navigation never reloads a style it has. | `navigate.ts` (604, 618) | navigation | property | proposed: invariants-navigation | `navigate.test.ts` |
| SVC-01 | A batched read returns for each key the value of the call of that key, whatever the order or number of keys; more than `max` keys become several calls. | `runtime/batch.ts` (1, 37) | services | property | proposed: invariants-server-services | none |
| SVC-02 | Calls with the same arguments while one runs share that run; a result of `cache` is dropped after `revalidate` of its tag and never after a tag it does not have. | `runtime/cache.ts` (131) | services | property | proposed: invariants-server-services | `cache.test.ts` |
| SVC-03 | The rate limiter never allows more than its limit in a window, for any request sequence. | `runtime/rate-limit.ts` | services | property | proposed: invariants-server-services | `rate-limit.test.ts` |

## Modules with no invariant found

- `runtime/client/page.ts`: helpers for `#defer` warning and `#head` markup, no state.
- `runtime/client/errors.ts` apart from BLK-04 and SCP-20: reporting helpers.
- `runtime/client/handlers.ts` apart from ORD-14: event dispatch glue.
- `codegen/markup.ts`, `codegen/rewrite.ts`, `analyze.ts` (3.5k lines): the rows above are those with a statement a test can falsify. The rest is parsing and printing, covered by `fixtures.test.ts` snapshots. `analyze.ts` rules (957, 1563, 1763, 3383) are local edge cases, each already pinned by a fixture.
- `runtime/*` modules not listed (devtools, forms, produce, otel, trace, cookies, env, router, routes, rpc, loader, sheets, secrets, trusted, validate, standard-schema, view-transitions, hot, nodes, events): outside the scope of this story. `forms.ts`, `produce*.ts` and `rpc.ts` are candidates for a later round.

## Counts

Rows by value of the area column (144 in all). Two rows sit in another section than their area: ORD-23 (compiler) and TPL-12 (scopes).

| area | rows | covered by |
| --- | --- | --- |
| order | 24 | invariants-update-order, invariants-block-machines, invariants-signal-model, invariants-scope-lifetimes |
| scopes | 21 | invariants-scope-lifetimes, invariants-block-machines |
| resume | 12 | invariants-resume-roundtrip, invariants-block-machines, one proposed |
| stream | 14 | invariants-server-streaming, invariants-update-order |
| blocks | 17 | invariants-block-machines, invariants-update-order |
| markers | 13 | invariants-template-markers |
| compiler | 24 | invariants-compiler-stages |
| model | 6 | invariants-signal-model |
| request | 4 | proposed: invariants-request-handling |
| stores | 4 | proposed: invariants-stores-and-guesses |
| navigation | 2 | proposed: invariants-navigation |
| services | 3 | proposed: invariants-server-services |
