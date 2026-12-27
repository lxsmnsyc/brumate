# Outcome: navigate-streamed-loading

## Built

- A client navigation to a page with no `</html>` shows its `#loading` fallbacks, then their bodies.
- `runtime/page-end.ts` holds `PAGE_END` (`<!--b-page-end-->`) and `HTML_END`, the pattern for the end of the first render.
- `runtime/server.ts` (`writeParts`) writes the mark after a first render that has no `</html>`, when the response goes on.
- `runtime/navigate.ts` swaps the page in at `</html>` or at the mark. A mark before a `</html>` is content.
- `runtime/testing.ts` (`visit` of `brumate/testing`) ends the first render at the same places. For happy-dom it parses a page with no `<html>` or `<body>` tag inside `<body>`, so the boundary comments stay.
- `website/docs/page-format.md`, `website/docs/reference-server.md` and the doc block of `render` say that a server that joins the parts itself writes the mark.
- Tests: `packages/brumate/test/navigate-streamed.test.ts`, `packages/brumate/test/testing-streamed.test.ts`, and the e2e suite `fragment` (`e2e/suites/fragment.mjs`).

## Cause

`packages/brumate/src/runtime/navigate.ts:735` at 5f8dea85 (`const HTML_END = /<\/html\s*>/gi`, read by the loop in `load` at lines 911-928). `visit` in `runtime/testing.ts` had the same rule.

A root component with no `<html>` renders a response with no `</html>`. The loop then read the whole stream and parsed it as the first render. The body `<template>` and its swap script landed in the `DOMParser` document, where scripts do not run, and only the route nodes and state records moved into the page. `failPending` then reported the boundary as lost. No fallback showed either, because the page changed only when the stream ended.

A root with no `<html>` is supported: the `start` and `end` options of `website/docs/reference-server.md` are for it. The probe app was not at fault. Every example has `<html>`, which is why no e2e step showed the bug.

0.10.1 (`origin/main`, 899cc65e) has the bug.

## Proof

- base (5f8dea85): `pnpm --filter brumate exec vitest run navigate-streamed` without the `src` change: the 6 tests of the first version fail. `testing-streamed` times out without the `testing.ts` change. `node e2e/run.mjs --only fragment`: the first step fails.
- base (899cc65e, 0.10.1): the probe app in Chrome logs `The page stopped loading before this part arrived` after a navigation, and not on a direct load.
- branch: the two vitest files pass (8 tests), `fragment` passes (2 steps), and the probe app shows the body after a navigation to `/loading` and `/defer`.

## Deviations

- Outside the owned paths: `packages/brumate/src/runtime/testing.ts`, the new `packages/brumate/src/runtime/page-end.ts`, `website/docs/page-format.md` and `website/docs/reference-server.md`.
- `packages/brumate/test/render.test.ts`: one assertion expects the mark after `end`.
- The unit tests render with `start: '<body>'`, because happy-dom drops the comments of a document with no `<body>` tag. Chrome keeps them; the e2e suite covers that page.
- The e2e app is written into `e2e/.output/fragment` and built with the Vite of `examples/todos`, so no package or lockfile changes.

## Stubs left

- None.

## Gotchas

- Fit with `fix/streamed-load-trigger` (87eb5bd1): it wraps the loop after the first render in `navigate.ts`. This node changes `HTML_END` and one comment. That loop now also runs for pages with no `<html>`.
- Fit with `fix/streamed-fallback-cleanup` and `fix/portal-moves-children`: their `navigate.ts` and `server.ts` edits are in other functions.
- A server that joins the parts of `render()` itself writes `<!--b-page-end-->` itself. The docs say so.
- A page whose `</html>` arrives in a later piece than a `<!--b-page-end-->` in its content is cut at that content. It needs the literal mark in a script or raw HTML, and a first render that the network splits.
- happy-dom still drops the comments of such a page in a client navigation inside a `visit` test.
- The dev and production servers need the same build of server and loader: an older loader ignores the mark.

## Proposed learnings

- Test a streaming or navigation feature also with a root component that renders no `<html>` | every example has one, so the path had no test | packages/brumate/src/runtime | yes

## Verification

- `pnpm build`, `pnpm typecheck`, `npx oxlint`, `npx oxfmt --check`: pass.
- `pnpm --filter brumate exec vitest run --maxWorkers=2`: 4464 pass, 5 expected failures.
- `pnpm --filter website test`: 345 pass.
- `node e2e/run.mjs --only fragment,todos`: 12 steps pass.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `pnpm bench --only brumate --scenario todos`: JS before `load` is 15.1 kB gzip on base and on branch (37.0 kB raw).

## Size

- Estimated M, actual S. The fix is one mark and one pattern.
- Risk estimated medium, measured low. Only responses that stream with no `</html>` change.

## Other findings

- happy-dom drops the comments of a `DOMParser` document that has no `<body>` tag.
