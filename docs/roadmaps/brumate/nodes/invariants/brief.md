---
id: invariants
title: Find the implicit invariants, then prove them or find counterexamples
status: active
priority: must
type: story
outline: false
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
- Survey on 2026-12-09: fast-check is not a dependency yet. Existing guards are example-based: `test/order.test.ts`, `test/client-order.test.ts`, `test/scope-ids.test.ts`, `test/state-dedupe.test.ts`, `test/clone-bodies.test.ts`, `test/resume.test.ts`, and the table-driven `test/differential/` (server render against browser render). The client runtime is 8.6k lines in `runtime/client/*` (`updates.ts` 1.2k, `waits.ts` 0.9k), `runtime/server.ts` 5k, `codegen/*` 11k. TLC is not installed, so the formal model is an exhaustive TypeScript search with a TLA+ statement.
- Children: `invariants-inventory` (the list), `property-harness` (fast-check and helpers), then one test node per area: `invariants-update-order`, `invariants-scope-lifetimes`, `invariants-resume-roundtrip`, `invariants-server-streaming`, `invariants-block-machines`, `invariants-template-markers`, `invariants-compiler-stages`, and `invariants-signal-model`. Added later: `invariants-request-handling`, `invariants-stores-navigation`, `invariants-server-services` (2026-12-09, from the inventory) and `invariants-ui` (2026-12-14, from a test-strategy audit: the `simplify-ui-*` nodes had no guard beyond examples and e2e). The area nodes own separate folders under `packages/brumate/test/property/`, so they run in parallel after the harness. The inventory runs beside them and assigns its rows to them.
- A counterexample is not fixed inside a child. The child pins it with an `it.fails` test and reports a fix node in its outcome; the orchestrator adds the fix node to 0.11.0 (`release/0.11`).
- The story PR goes into `release/0.11`. `simplify` depends on this story.

## Acceptance

- [ ] Every child is done and its tests pass with `pnpm --filter brumate test property`.
- [ ] `inventory.md` lists every invariant found with its source and covering test, and no row lacks a cover.
- [ ] Every counterexample has an `it.fails` test and a fix node in 0.11.0, or is recorded as an accepted divergence with a reason.
- [ ] The property suite runs in under 3 minutes with default run counts, and `pnpm test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass on the story branch.
- [ ] No file under `packages/*/src` changes in this story; fixes land in their own nodes.
