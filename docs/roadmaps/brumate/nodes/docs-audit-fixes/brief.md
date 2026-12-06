---
id: docs-audit-fixes
title: The code fixes the docs audit found
status: done
priority: should
type: fix
story:
early: false
outline: false
milestone: 0.10.0
target:
ship: auto
land: auto
from:
size: M
risk: low
spike: false
hypothesis:
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-11-28
spent: 195075
owns:
  - docs/roadmaps/brumate/nodes/docs-audit-fixes/**
shared:
  - packages/brumate/src/error-catalog.ts
  - packages/brumate/src/runtime/loader.ts
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/vite.ts
  - packages/brumate/src/index.ts
  - packages/brumate/test/check-command.test.ts
  - packages/brumate/test/vite*.test.ts
  - website/docs/**
  - docs/decisions.md
  - .changeset/*.md
reserves: []
provides: []
depends_on:
  - on: docs-audit
    kind: hard
    why: fixes the findings in its outcome
---

# The code fixes the docs audit found

## Goal

docs-audit (#544, 2026-11-27) fixed every docs page but left five findings that need code or files outside its paths. The maintainer expected the audit to fix everything, so this node finishes it before 0.10.0.

## Context

Read `nodes/docs-audit/outcome.md` (findings section). The five items:

1. `renderErrorsPage` (`packages/brumate/src/error-catalog.ts`, about line 1341) writes `website/docs/errors.md` without `type: reference` front matter, so `docs_check.py` reports it. Add it and regenerate the page with `UPDATE_SKILL=1` in the check-command test.
2. Stale comments say the core loads on the first event: `runtime/loader.ts:13-16` and `runtime/server.ts:4648-4652`. `boot.ts` loads it at start. Fix the comments.
3. `vite.ts:1727-1739`: when `.brumate/hints.json` is missing, a server that only calls `render()` loads no client code and prints no warning. Warn once, with the same "Build the client first" wording as the routes failure, unless a `bundles` option is given. Add a test that fails on base. Update `website/docs/reference-server.md` and `deploying.md` if the text changes.
4. About 40 exports of `packages/brumate/src/index.ts` have no reference entry (`docs_check.py --exports`). Do not remove or rename any export. Keep in the reference every export a user or tool outside this repo calls. Mark the rest `@internal` in their doc comment, the way the repo already does if it does, and say in `website/docs/reference-plugin.md` that exports not listed there are internal and can change. List the split in the outcome.
5. `docs/decisions.md:145` still describes the `next` branch policy. Since 0.8.0 each minor gets `release/<x.y>` and `next` is closed. Update the entry to the current state.

## Acceptance

- [ ] `docs_check.py website/docs` reports no errors.
- [ ] The hints warning has a test that fails on base and passes here.
- [ ] Every export is in the reference or marked internal; no export removed.
- [ ] A patch changeset for the warning.
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`; the check-command and skill tests pass; `pnpm --filter website check:samples` passes.

## Sizing

M: a generator line, two comments, one warning with a test, a pass over 40 exports, one decisions entry.
