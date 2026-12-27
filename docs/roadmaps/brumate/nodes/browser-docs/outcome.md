# Outcome: browser-docs

## Built

- `website/docs/browsers.md`, in the Reference group of the sidebar and linked from the introduction. It names the floor, what tests and what lint cover, the limits and how to set a lower `build.target`.
- `README.md` states the floor in one line and links the page.
- `.github/workflows/test.yml` runs `pnpm check:browsers` and `pnpm test:scripts` after lint.
- `FormFilterBarDemo.brm` sorts the filtered copy with `sort`.
- `CopyMarkdown.brm` uses `writeText` without `ClipboardItem`. With it, the blob is built as `text/plain`.
- `.changeset/supported-browsers.md` (`brumate` and `@brumate/ui`, minor) states the supported browsers. `devtools-firefox-114.md` no longer says that the panel works in Firefox 114.
- `website/docs/navigation.md` names the versions that view transition classes and types need.

## Proof

"Copy Markdown" with `ClipboardItem`, in Chrome 159 on the preview server (`node scripts/preview.ts`), which serves `.md` as `application/octet-stream`:

- base: the `ClipboardItem` path of 9dff5007 fails with `NotAllowedError: ... Type text/plain does not match the blob's type application/octet-stream`.
- branch: the button shows "Copied" and the clipboard holds the Markdown.

In the same browser on the branch:

- With `ClipboardItem` deleted before the page loads: the clipboard holds the Markdown.
- With `Array.prototype.toSorted` deleted: the `/ui/form` filter demo sorts by name and by price and filters, with no page error.

## Deviations

- `website/src/docs.ts` and `website/docs/index.md` add the page to the navigation.
- A review asked for the changeset and the edits to `navigation.md` and `devtools-firefox-114.md`.
- The second fault of "Copy Markdown", the blob type, was not in the brief.

## Stubs left

- None.

## Gotchas

- `check:browsers` in CI reads sources only. No `--dist` folder is scanned.
- `--dist website/dist/client` still exits 1, with 13 sites (15 before).
- The versions, the Vite version and the tested builds are written in the page. `scripts/browsers.test.ts` does not read the page.

## Proposed learnings

- Update `website/docs/browsers.md` when `.browserslistrc` changes | the page repeats the versions | website/docs | yes (a test could compare them)

## Verification

- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm check:browsers` (0 violations): pass.
- `pnpm test:scripts`: 42 passed. `pnpm --filter website test`: 345 passed.
- `pnpm --filter website check:samples`: 72 samples, 0 problems. `pnpm --filter website build`: pass.
- `vite build --app --target chrome100,safari15` in `examples/todos`: pass.
- The page at 1280 px and 390 px: no horizontal overflow, no console error.
- No workflow was run.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
