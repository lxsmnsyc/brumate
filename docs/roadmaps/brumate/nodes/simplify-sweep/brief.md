---
id: simplify-sweep
title: Remove the duplicates and unused exports across areas, and total the lines
status: todo
priority: must
type: refactor
story: simplify
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
size: M
risk: low
spike: false
verify: pnpm build && pnpm test && pnpm --filter website check:samples
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/src/**
  - packages/ui/src/**
shared: []
reserves: []
provides: []
depends_on:
  - on: simplify-analyze
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-client-runtime
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-codegen-client
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-codegen-markup
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-compiler-modules
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-devtools
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-editor-tooling
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-runtime-rest
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-scan
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-server-runtime
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-ui-collections
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-ui-color-date
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-ui-rest
    kind: hard
    why: the sweep removes what is left once every area node has landed
  - on: simplify-vite
    kind: hard
    why: the sweep removes what is left once every area node has landed
---

# Remove the duplicates and unused exports across areas, and total the lines

## Goal

Run last. Remove what the area nodes could not touch because two nodes owned the files: a helper written in two areas, an export that lost its last importer in another area, a flag whose off path is gone. Then record the lines removed per package for the story.

## Context

- Source: story [simplify](../simplify/brief.md). The area nodes own disjoint paths, so a helper that exists in two of them (`calleeName`, `hasUseServer`, `isThenable`, `isFile`, `importSource`, `callsTemplate`) is left by the first node and removed here.
- The scan list is in `nodes/simplify-scan/candidates.md`. Rerun the scan after the area nodes land: `npx knip --workspace packages/brumate --include exports` and the coverage run with `--coverage.include='src/**'`.

## Acceptance

- [ ] `outcome.md` has the lines of `packages/brumate/src` and `packages/ui/src` on the base of the story and on its tip, with `git diff --stat`.
- [ ] A second knip run lists no unused export that a deletion of the story caused.
- [ ] Behavior is unchanged: `pnpm test`, `pnpm --filter website check:samples` and `pnpm e2e` give the same result as on the base commit.
- [ ] Every snapshot diff is explained; `pnpm bench --only brumate --scenario todos` is recorded, not gated.
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

M: small edits in many files after the area nodes have landed.

## Notes for the worker

- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler.
- No changeset: no user-visible change.
