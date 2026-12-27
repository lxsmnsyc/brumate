---
id: template-insert-flag
title: A template without state shows in a production build
status: done
spent: 380247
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
verify: pnpm --filter brumate test feature-flags
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/features.ts
  - packages/brumate/src/runtime/features.ts
  - packages/brumate/src/runtime/client/**
  - packages/brumate/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# A template without state shows in a production build

## Goal

A `#template` that the browser renders shows its markup in a production build, whatever else the app uses.

## Context

Found by the review of `portal-leftovers` (2026-12-27), in a Chrome production build of the 0.11 batch.

- `<button onClick=(() => (a = !a))>a</button> #if (a) { <div>{row()}</div> } #template row() { <b>x</b> }`, with `a` true at the start. Close and open again: the page shows `[object Object]`. In dev and in the tests it works, because every feature is on there.
- Cause to check: `getFeatures` in `packages/brumate/src/features.ts` turns `templates` on for an exported template and for `$$b.raw(…)` or `$$b.rawNodes(…)` with a scope. A template with no scope gives `rawNodes($$f)`, and the insert of a `RawNodes` value in `runtime/client/children.ts` is behind `HAS_TEMPLATES`.
- Find out in which release it started.

## Acceptance

- [ ] A test with the features that `getFeatures` gives for the page, and not with all of them on, for a template in `#if`, `#for`, `#key`, in children, in an attribute-free text place, called twice, and passed as a prop. Those with the bug fail before the fix.
- [ ] The other features are checked for the same gap: for each flag, the code behind it is compared with what `getFeatures` looks for. A test renders each fixture of `test/render` in the browser with only its own features on, if that is possible in a short run.
- [ ] The gzip size of `todos` does not grow, or `outcome.md` says why.
- [ ] A production build in Chrome shows the page right.
- [ ] A changeset (patch).

## Sizing

S for the fix. The check of all flags is most of the work.
