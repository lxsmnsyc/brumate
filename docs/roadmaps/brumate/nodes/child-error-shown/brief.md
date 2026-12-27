---
id: child-error-shown
title: A compile error in a child component is shown
status: done
spent: 60000
priority: must
type: fix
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
verify: pnpm --filter brumate test project
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/project.ts
  - packages/brumate/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# A compile error in a child component is shown

## Goal

When an imported `.brm` file has a compile error, dev, build and `brumate check` show that error with its file and line.

## Context

Found by the review of `module-script-names` (2026-12-27). In `main` since 0.10.0 (e81e3907).

- `App.brm` renders `<Child />`, and `Child.brm` is `<p>{</p>`. Dev and build report `Cannot read properties of undefined (reading 'has')`.
- Cause: `analyzeProjectDefers` in `packages/brumate/src/project.ts` leaves a file that failed out of `browser`, and then reads `browser.get(target)!` (near line 613). The lookup near line 520 allows for a missing entry.

## Acceptance

- [ ] Tests for a syntax error and an analysis error in a child, in a child of a child, in a child behind `#defer`, and in two children at once. The real error is shown. They fail before the fix.
- [ ] The other maps in `project.ts` that a failed file is left out of are checked for the same fault.
- [ ] In dev, the page works again after the child is fixed, without a restart.
- [ ] A changeset (patch).

## Sizing

S: one lookup.
