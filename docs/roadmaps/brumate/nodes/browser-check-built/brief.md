---
id: browser-check-built
title: The browser check reports no false positive in built apps
status: done
spent: 306109
priority: must
type: chore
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
verify: pnpm test:scripts && pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - scripts/check-browsers.ts
  - scripts/browsers.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-fix-ui
    kind: hard
    why: its review found and traced the sites
---

# The browser check reports no false positive in built apps

## Goal

`pnpm check:browsers --dist` on an app that uses every `@brumate/ui` part reports only real uses, and the script sees a property that is read as `x["name"]`.

## Context

- Found by browser-fix-ui (2026-12-26). A built app with `TokenInput`, `Link`, `MenuItem`, `NavigationTreeItemLink` and `ToggleButton` reports 20 `[api] role` sites (`Element.role`, Firefox 119). All are false positives. 15 read `field.role`, a store field in `packages/ui/src/TokenInput.brm:221`, which the compiler repeats in each update function. 5 read `mergeAttributes([...]).role`: the compiler writes `["role"]` on a plain object (`codegen/client.ts:1485`), and the minifier turns it into `.role`.
- Do not change the compiler output or the ui sources to please the check: a guard there costs bytes in every app and fixes nothing. Change the script.
- The name alone cannot tell a plain object from an element. `Element.role` and the `aria*` properties reflect attributes, and those names are common fields of plain objects. One way out: for a name that only reflects an ARIA attribute, on an unknown receiver, list the site apart as "unsure" without setting the exit code, and keep it a violation on a receiver the script knows to be an element. Another: scan a build that is not minified, where the code still names `mergeAttributes`. Pick the one that hides the least, and state in the header what it hides.
- `document["startViewTransition"](f)` and `el["role"]` give 0 violations today, and the dotted forms give 1. Read a string key like a name.
- Line 6 of the header says that `--dist` scans .css files. It scans only .js and .mjs (line 1389), as lines 12 to 14 say. Correct line 6.

## Acceptance

- [ ] `--dist` on a production build of an app that uses every part of `@brumate/ui` (`examples/ui`, or a scratch app when it lacks parts) reports 0 violations, or `outcome.md` explains each site left.
- [ ] Tests cover: a string key, a plain object with a `role` field, and a real use on an element that is still reported.
- [ ] `pnpm check:browsers` still exits 0, and the guard and ignore tests pass unchanged.
- [ ] No file under `packages/` changes.
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
