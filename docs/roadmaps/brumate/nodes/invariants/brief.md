---
id: invariants
title: Find the implicit invariants, then prove them or find counterexamples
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
depends_on: []
---

# Find the implicit invariants, then prove them or find counterexamples

## Goal

List the invariants the code relies on but never states, and for each one either prove it, test it as a property, or find a counterexample.

## Context

- Cut in chat on 2026-12-06 by the maintainer. "All" has no end, so the story starts with an inventory and fixes its scope from it.
- Candidates: the order of updates and glitch-free memos (#152, docs on the diamond case in #546), scopes and cleanups that end when a block closes, the page state the browser resumes matching what the server rendered, the block state machines (state-machine scan of 2026-11-07), markers and walks of cloned templates.
- Tools: property-based and model-based tests (fast-check) against the runtime, and a formal model (TLA+ or exhaustive model checking) only for the small core where a proof pays off: the signal graph and the update order.
- Each counterexample becomes a fix node in 0.11.0. The tests are the safety net for the simplify story.

Outline: not broken into a brief yet. Refine it when `plan.py refine` lists it.
