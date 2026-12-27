---
id: streamed-fallback-cleanup
title: A fallback that the stream replaces runs its cleanups
status: done
spent: 533888
priority: should
type: fix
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
hypothesis:
verify: pnpm --filter brumate test property/scope-lifetimes
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/runtime/boot.ts
  - packages/brumate/src/runtime/client/resume.ts
  - packages/brumate/test/**
  - website/docs/page-format.md
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: its it.fails test pins the bug
  - on: restart-before-core
    kind: hard
    why: changes the same code of the loader and of resume
---

# A fallback that the stream replaces runs its cleanups

## Goal

A component in the fallback of a streamed `#loading` or `#defer` is destroyed, with its cleanups, when the streamed body takes its place.

## Context

- Found by `for-else-cleanup` (2026-12-26). The script of the stream swaps the markup, and nothing tells the client. The cleanups of the fallback run when an outer block closes, or never. An `it.fails` test in `test/property/scope-lifetimes/fallbacks.test.ts` pins it for `#loading`.
- `#defer` has the same gap. The review ran `#defer ('load')` with a component in `#else`: the body shows, no cleanup runs, and the scope of the fallback stays in `scopes`.
- A fallback whose `$client` code never ran has nothing to clean up. The bug needs a fallback that was already live, so the page must have loaded its code before the body arrives.
- The script of the stream is on every streamed page, so its size counts. Look for a way in the client first, such as a check of the range when the new state arrives.

## Acceptance

- [ ] The pin is a plain test, and a test covers `#defer`.
- [ ] No scope of the fallback stays in `scopes` after the body arrived, whether the core started before or after the swap.
- [ ] `outcome.md` gives the bytes added to a streamed page and to `todos`.
- [ ] A changeset (patch).
