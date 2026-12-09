---
id: property-harness
title: Add fast-check and shared helpers for property tests
status: active
priority: must
type: chore
story: invariants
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
verify: pnpm --filter brumate test property/support
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/brumate/test/property/support/**
  - packages/brumate/package.json
  - pnpm-lock.yaml
  - packages/brumate/vitest.config.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Add fast-check and shared helpers for property tests

## Goal

Add `fast-check` as a dev dependency of `packages/brumate` and a small `test/property/support/` folder, so the area children write property tests the same way and never touch `package.json` or the lockfile.

## Context

- fast-check is not a dependency anywhere in the repo today. The tests are snapshot-heavy; the nearest thing to a property test is `test/differential/` (server render against browser render over a data table).
- Helpers to write: `run.ts` (one `assertProperty` that reads `FC_RUNS` and `FC_SEED`, defaults to a pinned seed, prints the seed and the shrunk case on failure), a happy-dom page loader that compiles a `.brm` source string and resumes it (extract the pattern from `test/resume.test.ts` and `test/client-order.test.ts`; do not edit those files), and a generator for small `.brm` component sources (state, memos, effects, `#if`, `#for`, props) that always compile without warnings.
- The generator is shared by the update-order, scope-lifetime, resume and compiler-stage children. Keep it small and typed; they extend it in their own folders.

## Acceptance

- [ ] `fast-check` is in `devDependencies` of `packages/brumate` and `pnpm-lock.yaml` is updated; `pnpm install --frozen-lockfile` passes.
- [ ] `packages/brumate/test/property/support/` has the helpers and a self-test that generates 100 sources and compiles each without errors or warnings.
- [ ] `pnpm --filter brumate test property/support` passes.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

Small: one dependency, three helper files and a self-test.

## Notes for the worker

- Check the repo for a pnpm `minimumReleaseAge` or catalog rule before choosing the version.
- Keep the support API stable once merged: five children import it.
