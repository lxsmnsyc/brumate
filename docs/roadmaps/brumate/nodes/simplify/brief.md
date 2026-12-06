---
id: simplify
title: Simplify: trim as much code as the tests allow
status: todo
priority: must
type: story
outline: true
milestone: 0.11.0
target:
from:
size: L
spike: false
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-06
owns: []
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: its property tests guard the deletions
---

# Simplify: trim as much code as the tests allow

## Goal

Delete as much code as possible without changing behavior. Half of the codebase was the maintainer's figure, not a target (2026-12-06): this is a simplification goal.

## Context

- Size on 2026-12-06: `packages/brumate/src` 70k lines, `packages/ui/src` 28k. Largest files: `runtime/server.ts` 4.7k, `codegen/markup.ts` 3.8k, `analyze.ts` 3.5k, `vite.ts` 3.3k.
- Start with a scan: code no test runs (the coverage script), unused exports, the same logic written twice in the server and client codegen, and paths left after no-client-html.
- "Without breaking anything": the full `pnpm test`, e2e, website samples and the todos bench stay the same. The outcome records the lines removed per package.

Outline: not broken into a brief yet. Refine it when `plan.py refine` lists it.
