# Outcome: streamed-fallback-cleanup

## Built

- The server names the scopes of a fallback. A streamed `#loading` body carries them in `b-gone` on its state record. A `#defer` block has `<template b-held="<boundary>" b-gone="<ids>">` after its `<!--/l-->`, written by `holdFallback`, from the render of the page and not of the request for the body. It is in the block, so it moves and goes with its route on navigation. The core removes it once it has read it, so it does not stay after the body.
- The core destroys them when it reads the body's record (`destroyFallbacks` in `runtime/client/resume.ts`), in any order of core start, swap and record. The content of a `#portal` in the fallback leaves too.
- A block inside a fallback sends no body once the outer body was sent. A body it sent before is added to the outer list. A block inside a `#try` that `#catch` replaced sends no body either.
- `website/docs/page-format.md` and changeset `.changeset/streamed-fallback-cleanup.md` (patch).

## Proof

- base: f728c0ac, `pnpm --filter brumate test scope-lifetimes/streamed.test.ts scope-lifetimes/fallbacks.test.ts` with the base `server.ts`, `resume.ts` and `navigate.ts`: 25 of 68 fail, including the former `it.fails` pin.
- branch: all pass.

## Differences from a block that closes in the browser

- A cleanup runs after the markup of the fallback left the page. An element it holds reads `isConnected` as false, and a focused field has already lost focus.
- A fallback that the core never ran has no cleanup to run.

## Bytes

- `todos`, `pnpm bench --only brumate --scenario todos`: JS before `load` 15,504 B gzip (base 15,505 B), all client JS in dist 36,166 B (base 36,165 B). The base numbers are from restart-before-core at f728c0ac.
- A streamed page whose fallback has no scope: 0 B of HTML.
- A `#loading` body whose fallback has scopes: ` b-gone="<ids>"` on its record, 14 B for two IDs.
- A `#defer` block whose fallback has scopes: one `<template>`, 46 B for two IDs.
- The swap script: 0 B.
- The core with late markup: +108 B gzip (esbuild bundle of `resume.ts`, minified: 13,543 B to 13,651 B).

## Deviations

- Outside the owned paths: `runtime/navigate.ts` adds `b-held` and `b-gone` to the attributes whose IDs it shifts.
- Outside the owned paths: `codegen/markup.ts` `emitDefer` calls `holdFallback`.
- The client alone could not do this, so the page format changed.

## Stubs left

- None.

## Gotchas

- `b-drop` is already the navigation attribute, so this one is `b-gone`.
- A block that the browser renders again in a fallback needs no ID of its own in the list: the block scope of the server is in `b-gone`, and what the browser renders in it goes with it. The review checked `#if`, `#else`, `#for`, `#key` and children in Chrome.

## Proposed learnings

- None.

## Other findings

- A streamed `#loading` body does not arrive after a partial navigation in Chrome: the fallback stays with `The page stopped loading before this part arrived`. The base does the same.
- After a partial navigation, the `#portal` content of a route's fallback is not in the page, because portals are outside the route region.
- A load trigger of a streamed body can start before the body's state record runs. It throws `TypeError: Cannot read properties of undefined (reading 'gone')` and the `$client` callback never runs. Reproduced in Chrome 159 on the base. The node `streamed-load-trigger` has it.
- A `#defer` in `<svg>` never gets its body, likely because the `tagName` of an SVG template is lowercase and `boot.ts` compares with `'TEMPLATE'` (not run on the base).
- An in-order render (no stream) keeps the fallback's scopes in the page state, and the content of a `#portal` in that fallback stays in the page.
- A `#defer` in a `#loading` fallback whose body arrives after the fallback left adds scopes with no markup.

## Verification

- `packages/brumate`: `vitest run --maxWorkers=2`, 228 files, 4495 passed, 4 expected fail. One snapshot changed, `render/deferred.txt`: the server module calls `holdFallback` after the fallback of the `#defer` block.
- `pnpm build`, `pnpm typecheck`, `oxfmt --check`, `pnpm --filter website check:samples`: pass. `oxlint` exits 0.
- Chrome 159, a production build of a three-route app: a live fallback is destroyed for `#loading` loaded directly, and for `#defer` loaded directly and after a partial navigation. `#loading` after a partial navigation could not run, see Other findings. The browser needs a desktop user agent, because the server renders in order for a headless one.
- `pnpm e2e` did not run.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured medium. The client could not find the scopes alone, so server and client changed together.
