---
id: browser-build-target
title: Set the client build target from the browser query
status: dropped
priority: must
type: feature
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: medium
spike: false
verify: pnpm --filter brumate test vite
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/src/vite.ts
  - packages/brumate/test/vite-target.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-compat-check
    kind: hard
    why: reads the query from .browserslistrc, which the check node adds
---

# Set the client build target from the browser query

## Goal

The Vite plugin sets the target of the client build (JS and CSS) from the browserslist of the project, so syntax newer than the floor is lowered, unless the user set `build.target` or `build.cssTarget`. A project with no browserslist gets the query `cover 95%, not ie 11`.

## Context

- Source: story [browser-support](../browser-support/brief.md). Vite 8 defaults to `baseline-widely-available`, which is newer than Safari 15.6, so syntax in the client bundle of a user that Safari 15.6 lacks is not lowered. Confirm the current default in the installed Vite before changing anything.
- `packages/brumate/tsdown.config.ts` targets `node22` for the package. That stays. This node is about the build of the user's app, which includes `.brm` client modules and `@brumate/ui`.
- Lowering costs bytes. Report the gzip size of `todos` (`pnpm bench --only brumate --scenario todos`, run alone) before and after. The budget is 0.3 kB. If the cost is above it, the worker lists the lowered constructs and proposes which source forms avoid them.
- Read the plugin's existing `config` hook in `src/vite.ts` before adding a second one. Which package maps a query to Vite targets is the worker's choice (Vite's `build.target` takes esbuild-style names such as `chrome103`, `safari15`, `firefox115`).

## Acceptance

- [ ] With no `build.target` in the user config, the client environment's build target holds the oldest version per engine of the query. A test reads the resolved config and checks it.
- [ ] A user `build.target` or `build.cssTarget` is kept as is. A test covers it.
- [ ] The server environment is unchanged.
- [ ] The gzip size of `todos` is reported in `outcome.md` against the baseline in [docs/performance.md](../../../../performance.md), within 0.3 kB or with the lowered constructs listed.
- [ ] `pnpm build` then `pnpm --filter brumate test` and `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

Uncertainty medium (query to target mapping, size effect). Blast radius medium (the plugin config hook). Verifiable by test and bench.

## Notes for the worker

- Examples, the website and tests import `brumate/dist`. Run `pnpm build` after the change.
- Do not restyle `boot.ts`.
