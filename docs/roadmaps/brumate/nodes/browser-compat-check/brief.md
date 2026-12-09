---
id: browser-compat-check
title: Check shipped client code against the browser query
status: active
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
size: M
risk: low
spike: false
verify: pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
owns:
  - package.json
  - scripts/check-browsers.ts
  - scripts/browsers.test.ts
  - .browserslistrc
shared: []
reserves: []
provides: []
depends_on: []
---

# Check shipped client code against the browser query

## Goal

Put the query `cover 95%, not ie 11` in one place (`.browserslistrc`) and add `pnpm check:browsers`. The script reports every use of a JS API, JS syntax or CSS feature in shipped client code that a browser of the query lacks. It freezes the list of violations that the fix nodes then clear.

## Context

- Source: the story [browser-support](../browser-support/brief.md). Floor on 2026-12-09, from `npx browserslist "cover 95%, not ie 11"`: Chrome 103, Firefox 115, Safari and iOS 15.6, Samsung 29, UC 15.5, QQ 14.9.
- Shipped client code is `packages/brumate/src/runtime/boot.ts`, `runtime/client.ts`, `runtime/client/**`, `runtime/navigate.ts`, `runtime/events.ts`, `runtime/view-transitions.ts` and the other runtime files the browser loads, `packages/ui/src/**` (`.ts` and the script and `<style>` parts of `.brm`), and the code `codegen/client.ts` and `codegen/render.ts` write. Server-only files (`runtime/server.ts`, `src/codegen/**` as compiler code, `vite.ts`, `cli.ts`) run on Node 22 and are out of scope.
- `runtime/devtools*` and `devtools-panel/**` load in the browser in dev only. Report them in a separate class so the fix nodes can decide.
- Tooling survey (npm, 2026-12-09): `eslint-plugin-compat` 7.0.2 (browserslist + MDN data, needs ESLint), `eslint-plugin-es-x` 10.1.0 (syntax and built-ins by ES version, not by browser), `@mdn/browser-compat-data` 8.1.12 (the data), `doiuse` 6.0.6 and `stylelint-no-unsupported-browser-features` (CSS), `lightningcss` 1.33.0 (CSS targets from browserslist). The repo lints with oxlint, which has no browserslist rule. A script with `oxc-parser` (already a dev dependency of `packages/ui`) plus `@mdn/browser-compat-data` and `browserslist` avoids adding ESLint. The worker picks the approach and writes the reason in `log.md`.
- Evidence of the survey at commit 55b519eb, in shipped code: `String.prototype.replaceAll`, `Array.prototype.at`, `Object.hasOwn`, `requestIdleCallback` (falls back to `setTimeout`), `document.startViewTransition` (guarded by `typeof`) and `checkVisibility` (guarded) all fall inside the floor or are guarded. Violations: a regex lookbehind in `packages/ui/src/token-field.ts:58` (Safari 16.4) and `toSorted`/`toReversed` in `runtime/devtools-panel/{search,page,activity,graph,issues}.ts` (Chrome 110, dev only). The story brief said 39 uses of `popover`. Those are the `Popover` component and its group, not the HTML `popover` attribute: no `showPopover`, `popover=` or `:popover-open` exists. The check must prove this by finding none.
- CSS in `@brumate/ui` is small (16 `<style>` blocks, `min()`/`max()`/`clamp()`, `:focus-within`, `:focus-visible`, `inset`, `:not()` lists), all inside the floor.

## Acceptance

- [ ] `.browserslistrc` holds `cover 95%, not ie 11`. `package.json` scripts have `check:browsers`.
- [ ] `pnpm check:browsers` parses the shipped client files above and the CSS of `packages/ui/src`, and prints each use of an API, syntax or CSS feature newer than the floor with file, line and the first version that has it.
- [ ] A test in `scripts/browsers.test.ts` feeds the script one sample with a violation of each kind (API, syntax, CSS) and one guarded use (`typeof x === 'function'`, `??` fallback) and checks that only the unguarded ones are reported.
- [ ] A guarded use is not reported. The rule for "guarded" is written in the script header.
- [ ] `outcome.md` lists the violations found, by area, so the fix nodes have a frozen list.
- [ ] Fast check passes: `pnpm check:browsers` runs (it may exit 1 until the fix nodes land, so wire it into CI in the docs node, not here), `pnpm lint && pnpm format:check && pnpm typecheck`.

## Sizing

Uncertainty medium (new tool in the repo, guard detection). Context load medium. Everything else low.

## Notes for the worker

- Do not add ESLint if a script does the job in fewer files.
- Check the built output of `pnpm build` too (`website` client build), not only the source, since the compiler writes client code that no source file shows.
- Do not edit the files with violations. The fix nodes own them.
