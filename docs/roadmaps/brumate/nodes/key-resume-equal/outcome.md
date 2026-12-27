# Outcome: key-resume-equal

## Built

- The server writes the key of each live `#key` block in the page state, after the slots of the block's scope (`$$b.appendKeys` in `runtime/server.ts`).
- The first update reads it with `$$b.takeSentKey` (`runtime/client/branches.ts`) before `rekey` compares, with `Object.is` as for later writes. `listSentKeys` in `codegen/scopes.ts` gives the order of the keys.
- A key is sent when it is a primitive (also NaN, null, undefined) or an object that a slot of the scope holds, also inside plain objects and arrays. Arrays and undefined are wrapped in an array.
- Not sent: a function, a symbol, a promise, any other object, and a read that throws. The first write then renders the body again, as before.
- A `#key` around a dynamic tag sends nothing, since `retag` reads the element.
- A `#key` that the browser renders notes its key with `$$b.noteKey`, which the render calls after the markup of the scope. A key that throws there, such as one of a memo that still loads, is not noted.
- The server and the browser attach an empty rejection handler to a key that is a promise.
- `website/docs/page-format.md` and a patch changeset.

### The two ways

- Compute the old key at the first write: 0 bytes in the state. Not built, so no numbers. `writeSlot` assigns the slot before the update code loads (`trigger` calls `loadModule`), and memos overwrite their slots too. It would need a hook before the write and a copy of the values that each key reads. A build flag could drop the hook from apps with no `#key`, but an app with one would pay for it on every page that writes.
- Send the key (chosen): bytes only on pages with a `#key` that can change. It keeps `Object.is` for objects in the state.

## Proof

- base: `fd6ff19a`, `pnpm --filter brumate test property/block-machines/key`: the pin was `it.fails` and passed as such. `#key (k % 2)` rendered `2:0:0` in place of `2:0:1`.
- branch: the pin is a plain test and passes. The body keeps its signal (`2:0:1`). New cases cover a memo, two signals and a prop, NaN, undefined, null, an object signal, a nested object, a `#for` row, a component, two writes that cancel out, and a changed key of each kind.

## Deviations

- Small edits outside the owned paths: `runtime/server.ts` (`appendKeys`, `isInState`) and the export line in `runtime/client.ts`.
- `codegen/markup.ts`: `emitSlots` writes the keys on the server and notes them in the browser, and `slotlessWait` starts after them. `codegen/render.ts` is unchanged.

## Stubs left

- None.

## Gotchas

- A scope's `s` in the page state can be longer than `plan.scopes.get(scope).slots`: the keys come after. New indices past the slots must skip `listSentKeys(plan, scope).length`.
- The server now evaluates each live key once per render of its scope, and the browser once per render of a scope that it creates.
- A primitive key is in the HTML. A key must not read a value that only the server may see.

## Proposed learnings

- None.

## Limits

The first write still renders the body again, also with an equal key, when:

- the key is a function, a symbol or a promise;
- the key is an object that no slot of its scope holds, also inside plain objects and arrays. An object held by a class instance, a Map or a Set counts as not held;
- the key throws during the render, such as a read of a memo that still loads in the browser;
- the browser inserts the block into a scope that it did not create, such as children that a server page inserts later. The key of the server is used there when the server sent one.

A promise that the key expression creates and then drops, such as `fail(k) ? 1 : 0`, has no handler. In the browser, `noteKey` handles only a key that is itself a promise.

## Verification

- `pnpm build`, `pnpm --filter brumate test`, `pnpm typecheck`, `oxfmt --check`, `oxlint` on the changed files and `pnpm --filter website check:samples`.
- New cases in `property/block-machines/key.test.ts` cover `#key` blocks that the browser renders: nested, in a `#for` row, a component, passed children, a `#loading` body, a template, around a dynamic tag, and a second equal write after a changed key. That case and the server rejection case fail without `noteKey` and without the handler.
- `pnpm bench --only brumate --scenario todos`: the client JS has the size of the base. `todos` has no `#key`.

### Bytes on a page with `#key`

- State: the key and a comma for each block in each instance, 2 bytes for a one-digit number (`[0]` to `[0,0]`). A scope with no slots also gets its `s` array.
- Client: `takeSentKey` is about 150 B minified, plus one call of about 20 B for each `#key` block. A module that renders a `#key` also keeps `noteKey`, about 150 B minified, plus one call with the key expression for each block.

## Size

- Estimated S, actual S to M. The review added the keys of blocks that the browser renders.
- Risk estimated medium, measured medium. The page format grows, and the server and the browser now run key expressions that they did not run before.
