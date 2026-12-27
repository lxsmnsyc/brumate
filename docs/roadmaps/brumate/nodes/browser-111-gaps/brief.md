---
id: browser-111-gaps
title: The examples and the website work in Chrome 111
status: done
spent: 303043
priority: must
type: fix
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
hypothesis:
verify: pnpm --filter website test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - examples/view-transitions/**
  - examples/tracker/src/routes/_layout.brm
  - website/src/components/Header.brm
  - website/src/styles.css
  - website/src/live/**
  - website/ui/demos/**
  - website/docs/navigation.md
  - website/docs/markup.md
  - website/docs/reference-blocks.md
  - packages/brumate/skills/brumate/references/events.md
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-fix-runtime
    kind: hard
    why: edits the same example
---

# The examples and the website work in Chrome 111

## Goal

The examples and the docs site run without errors in Chromium 111, and the docs say what a view transition needs there.

## Context

- Found by browser-old-engines (2026-12-26); its `outcome.md` on the branch `chore/browser-old-engines` (85cc751b) has the details.
- View transitions: Chromium 111 skips a transition when a named element has no `contain: layout` or `contain: paint`. The page still updates, and the console shows "Aborting transition. Element must contain paint or layout for view-transition-name". Decision: brumate does not add `contain` by itself, because it changes the layout of the element. The examples and the website header set `contain: layout` on the elements they name, and the docs say so in one or two sentences where they explain names.
- Live samples: `/docs/async-data`, `/docs/forms`, `/docs/observability` and `/docs/server-functions` throw `getSetCookie is not a function`, since `Headers.getSetCookie` came in Chrome 113 and the samples run `brumate/server` in the browser (`website/src/live/run.ts`). Add the method in the live runner when it is missing. Do not change `packages/brumate`: servers have it, and the guard would cost code for a case that only this website has. A `Headers` object of a browser hides `set-cookie` in responses, so check what the samples read.
- `/ui/selection-indicator` has low contrast in dark mode in 111, from the system colors `Highlight` and `HighlightText`. Use colors of the site instead.
- The two sites that fail in Firefox 114 belong to browser-docs, not here.
- The old browser is in `~/.cache/brumate-browsers/chromium/mac_arm-1097594`.

- Correction, 2026-12-26: the containment point above is wrong for users. It holds only for the pre-release snapshot 111.0.5563.0. The 111 release branch dropped the rule in 111.0.5563.22, and the first stable was .64. The `contain` changes were taken out in review, and running `transitions` in an old build moved to browser-old-engines.

## Acceptance

- [ ] In Chromium 111 the `transitions` suite passes, and the `website` and `tracker` suites pass except for steps that ui-keep-style-loop fixes. `outcome.md` lists them.
- [ ] The three suites pass in the current Chrome.
- [ ] `pnpm --filter website test`, `check:samples` and `build` pass, and so do `pnpm lint`, `pnpm format:check` and `pnpm typecheck`.
