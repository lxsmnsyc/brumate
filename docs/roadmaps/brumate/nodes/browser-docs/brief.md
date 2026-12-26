---
id: browser-docs
title: Document the supported browsers and check them in CI
status: done
spent: 402046
priority: must
type: docs
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: low
spike: false
verify: pnpm --filter website test
exclusive: []
fulfilled_by:
gate: false
owns:
  - website/docs/browsers.md
  - website/docs/index.md
  - README.md
  - .github/workflows/test.yml
  - website/ui/demos/FormFilterBarDemo.brm
  - website/src/components/CopyMarkdown.brm
shared:
  - website/docs/page-format.md
reserves: []
provides: []
depends_on:
  - on: browser-compat-check
    kind: hard
    why: the page states what this node found or built
  - on: browser-floor-vite
    kind: hard
    why: the page states what this node found or built
  - on: browser-check-built
    kind: hard
    why: CI runs the check that this node corrects
  - on: browser-old-engines
    kind: hard
    why: the page states what this node found or built
---

# Document the supported browsers and check them in CI

## Goal

Add the page `website/docs/browsers.md` and run `pnpm check:browsers` in CI, so the floor stays true.

## Context

- Source: story [browser-support](../browser-support/brief.md). Read the outcomes of the three dependencies for the facts. Follow the docs-site skill (a reference page with the query, the floor, limits, related) and the plain-writing skill.
- The page says: brumate supports the browsers of Vite's default `build.target` (the maintainer, 2026-12-15), the versions for the Vite major in the peer range (from Vite's resolved config, not copied from here), that the floor moves with a Vite major, that a project can set its own `build.target` and that brumate tests nothing below the default, that the plugin sets no target, which engines the project tests in (from the old-engines outcome) and that Safari is checked by lint only, with no browser run (the maintainer, 2026-12-15), what `pnpm check:browsers` checks, and that IE 11 is out (no ES modules, no Proxy).
- Add the page to the docs navigation the way other pages are listed (see [where-to-start.md](../../../../architecture/where-to-start.md), docs page). `pnpm --filter website check:samples` must still pass.
- CI (`.github/workflows/test.yml`) runs on a public repository only: check `gh repo view --json visibility` before any workflow edit, and run the checks locally. Do not trigger a run.
- `pnpm test:scripts` runs in no workflow and not in `pnpm test` (browser-floor-vite, 2026-12-26). Without it a Vite major that moves the default target fails nothing. Add it to CI beside `pnpm check:browsers`.
- `packages/ui/README.md`, `website/ui/introduction.md` and `website/ui/influences.md` already name the floor beside the 95% usage rule of `@brumate/ui`. Keep the new page consistent with them.
- Two places of the website fail in Firefox 114 (review of browser-check-built, 2026-12-26). `website/ui/demos/FormFilterBarDemo.brm:25` calls `toSorted` (Firefox 115): use a copy with `sort`. `website/src/components/CopyMarkdown.brm:12` uses `ClipboardItem` (Firefox 127), so "Copy Markdown" does nothing: test for it, and fall back to `navigator.clipboard.writeText`, as `devtools-panel/copy.ts` does. The website is not part of the promise of the story, and CI does not run the check on its build: the playground bundles server code and postcss, which give 12 more sites.
- The build target does not change, so no changeset is needed for the build. Add one only if the page or README count as user-visible in this repo's practice (they do not: docs need none).

- What was tested (browser-old-engines, 2026-12-26): the e2e suites pass on macOS in the current Chrome, in Chrome for Testing 113 (the first stable 113, the oldest release with an official download) and in the Chromium snapshot 111.0.5563.0, which is a pre-release build of 111. No released 111 or 112, no Firefox and no Safari was run: those are checked by lint only. Nobody needs `contain` for view transitions; that rule was only in builds before 111.0.5563.22. Chrome on macOS ignores the `ContextMenu` key before 147, so `ContextMenu` of `@brumate/ui` does not open from that key there.
- The runs in 111 and 113 are done by hand (`pnpm e2e --chrome 111`), not in CI. Do not say that CI covers them.

## Acceptance

- [ ] `website/docs/browsers.md` exists, is in the navigation, and `pnpm --filter website test && pnpm --filter website build` pass.
- [ ] `pnpm --filter website check:samples` passes.
- [ ] `.github/workflows/test.yml` has `pnpm check:browsers` and `pnpm test:scripts` steps after lint, and both pass locally.
- [ ] The filter demo and "Copy Markdown" work without `toSorted` and `ClipboardItem`.
- [ ] The README says in one line that brumate supports Vite's default browser target, and links the page.

## Sizing

One page, one CI line, one changeset. Context low.

## Notes for the worker

- Do not claim a browser is supported that the old-engines outcome did not cover. Say "checked by lint" for those.
