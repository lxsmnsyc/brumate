# Outcome: streamed-load-trigger

## Built

- `handle` (`runtime/client/handlers.ts`): when the element has an anchor, its scope is missing and records can still come, the handler goes on the `waiting` list. Records can still come while `document.readyState` is `loading`, a swap waits for a stylesheet (`self.$bN`), or a navigation reads its stream (`self.$bL`, set in `runtime/navigate.ts`).
- A state record, `DOMContentLoaded` and the end of a navigation (`brumate:wake`) wake the list. The waiting handlers keep their order. A later event on a ready element runs before them.
- A handler whose element left the page is dropped. `dispose` drops the list, and `boot.ts` runs no trigger of a stopped loader, so a restart runs each callback once.
- A navigation that replaces one which still streams cancels its reader. Before, `$bL` stayed 1 and the connection stayed open when the page had loaded early on hover.
- New build feature `streams` (`__BRUMATE_HAS_STREAMS__`): on when a component compiles to `$$ctx.boundary`, `defer` or `deferBlock`, or a route has `_loading.brm`. The waiting list and `$bL` are behind it. The check of a stopped loader in `boot.ts` and the reader cancel are not.
- `packages/brumate/test/streamed-load.test.ts`, a `streams` check in `feature-flags.test.ts`, a sentence in `website/docs/page-format.md`, a patch changeset.
- `$client` has the triggers `load`, `idle` and `visible`. It has no `media` trigger.

## Proof

- base: 5f8dea85, production build streamed over `node:http` in Chrome 159. Each `load` callback of a `#loading`, nested `#loading` and `#portal` body throws `Cannot read properties of undefined (reading 'gone')` and does not run, 3 of 3 runs. After a client navigation the bodies lose their `load`, `idle` and `visible` callbacks, except in the body that arrives last. `pnpm --filter brumate test streamed-load`: 8 of 8 fail.
- branch: every callback runs once and each `load` cleanup once, with no error, 3 of 3 runs for a page load and for a navigation. 8 of 8 tests pass.
- 0.10.1 (`origin/main`, 6a9e2ada) has the bug, on a page load and after a navigation, 3 of 3 runs each. The error reads `'id'` there.
- Existing tests missed it because they run all scripts of a chunk in one task.

## The two designs

- Record before the swap script (server): rejected. The record reads printed HTML back from the page, the core indexes the markers of the scopes, `$bQ` is set by the swap script, and `b-gone` would destroy a fallback that is still on screen. Portals of a body are parsed before both scripts.
- Record and swap in one script (server): no client bytes, but portals, two bodies that wait for stylesheets, and a core that loads during such a wait stay broken. A navigation holds the last node of a chunk back, so the body itself would show one chunk late unless the server adds a node after the script.
- The client waits: chosen. It covers all of these and events.
- A first client form retried on a timer. With a slow second body in a navigation it kept retrying and nested a promise each time (review: 36,555 timer calls in 30 s, heap 2.6 to 5.7 MB in 60 s). The list makes no timer calls.
- `streams` cases: every streamed markup goes through `Context.register`, which only `boundary`, `defer`, `deferBlock` and the route loading view reach. A streamed `#for` is a `#loading` around it. `gather` alone streams records and no markup. A page of another build loads in full (skew).
- `streams` misses a `#loading` component that the Vite plugin's scan does not reach, as for the other features. Such a page behaves as before this node.

## Fit with streamed-fallback-cleanup

- The order of the swap and the record does not change, so their cleanup of the fallback runs as they wrote it. Their change in `resume.ts` and `server.ts` and this one touch different files, except `navigate.ts`, which merges cleanly.
- `website/docs/page-format.md` conflicts: both add a bullet at the same place. Keep both.
- The comment of `STILL` in their `scope-lifetimes/streamed.test.ts` says a trigger can start before the record. That is fixed here, so those tests can use a trigger.

## Deviations

- Edits `website/docs/page-format.md`, which the brief owns, and no file outside the owned paths.
- `#defer` is tested with a body in the response of the page (`b-hole`). The `fetch` path of `defer.ts` adds its markup and records in one task, so it did not have the bug.

## Gotchas

- `lateMarkup` is on for every app with client navigation (the default). `streams` is not.
- A restart after the core has started runs the triggers of the page again, whose scopes are resumed (read in code, not streaming, unchanged).
- A waiting handler stays on the list when a visit aborts the stream and no page swap follows, such as a download link. The next record or the end of a later navigation wakes it (read in code, not tested).
- A navigation appends the record of a body when the next chunk arrives, or at the end of the stream (seen in this work, unchanged). Triggers and events of that body wait until then.
- `READ_PRINTED` walks the document when the record script runs, so it may miss printed HTML of a body whose swap waits for a stylesheet (read in code, not tested).
- A client navigation to a page without `<html>` does not run the swap scripts and reports lost bodies (seen with a test app, not looked into).

## Verification

- `pnpm --filter brumate test`: 227 files, 4471 passed, 5 expected failures.
- `pnpm build`, `pnpm typecheck`, `oxlint` on the changed files, root `oxfmt --check`, `pnpm --filter website check:samples`: pass.
- Chrome 159 with a body that settles after 30 s: 0 timer calls on a page load and 1 during a navigation, heap flat (2,026 to 2,087 KB over 20 s), `$bL` back to 0 after `history.back()`, no error on leaving the page or going back.

## Bundle size

- `todos`: 37.0 kB / 15.1 kB JS before `load` and 103.0 kB / 35.3 kB emitted, on base and on branch.
- Navigation on, no `#loading` or `#defer`: core chunk 20,115 B raw on base and branch (8,129 to 8,128 B gzip). Navigation chunk 4,513 to 4,533 B gzip (+20, the reader cancel).
- The check of a stopped loader is on every page: the loader chunk of a page without streaming grows by 12 B raw, 4 B gzip.
- With `#loading`: core 11,195 to 11,312 B (+117), navigation 4,512 to 4,574 B (+62), loader +10.
- Without the `streams` feature, an app without streamed blocks would pay the core bytes.

## Size

- Estimated S, actual M. The review changed the wait and added the build feature.
- Risk estimated medium, measured medium. It changes the loader, the core, the navigation and the build.
