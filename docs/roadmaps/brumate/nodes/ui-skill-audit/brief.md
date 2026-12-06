---
id: ui-skill-audit
title: The @brumate/ui skill matches the code of 0.10.0
status: done
priority: should
type: docs
story:
early: false
outline: false
milestone: 0.10.0
target:
ship: auto
land: auto
from:
size: S
risk: low
spike: false
hypothesis:
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-11-28
spent: 138764
owns:
  - packages/ui/skills/brumate-ui/**
  - docs/roadmaps/brumate/nodes/ui-skill-audit/**
shared:
  - .changeset/*.md
reserves: []
provides: []
depends_on:
  - on: docs-audit
    kind: hard
    why: the same audit, for the file docs-audit left out (finding 6)
---

# The @brumate/ui skill matches the code of 0.10.0

## Goal

docs-audit left `packages/ui/skills/brumate-ui/` out of its paths (finding 6 in its outcome). Every part, prop, context, export and sample the skill names exists in `packages/ui` on `release/0.10` and behaves as written.

## Context

- Same method as docs-audit (`nodes/docs-audit/outcome.md`): read the skill and its references against `packages/ui/src` and the ui guides in `website/ui/*.md`, which docs-audit already fixed.
- Code blocks must compile. Find the test that compiles the ui skill's blocks; if none exists, compile each `.brm` block by hand and say so in the outcome.
- A fix that needs a code change goes into the outcome as a finding.

## Acceptance

- [ ] Every name in the skill exists in the code; the outcome lists what was checked.
- [ ] Its code blocks compile.
- [ ] A patch changeset for `@brumate/ui` if the skill ships in the package.
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`.

## Sizing

S: one skill and its references.
