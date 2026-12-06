---
id: perf
title: Performance: make brumate faster where it counts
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
  - on: simplify
    kind: hard
    why: profile the trimmed code, not the code the simplify story removes
---

# Performance: make brumate faster where it counts

## Goal

A general performance pass (the maintainer, 2026-12-06; "100x faster" is the ambition, not a gate). Profile, then make the slow paths faster with measured gains.

## Context

- Paths to measure first: server render, compile time per `.brm`, dev server start, resume in the browser, updates in the browser. Compare with Marko and Solid where the benchmarks have them (`benchmarks/`).
- Each path with a gap gets its own node, run with the perf-pass skill. A gain counts only when it is larger than the noise.
- Size of the client stays recorded, not gated (since 0.9.0).

Outline: not broken into a brief yet. Refine it when `plan.py refine` lists it.
