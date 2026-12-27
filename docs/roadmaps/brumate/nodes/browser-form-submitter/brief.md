---
id: browser-form-submitter
title: A form action gets the clicked button in Chrome 111
status: done
spent: 346043
priority: must
type: fix
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: medium
spike: false
hypothesis:
verify: pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/src/runtime/rpc.ts
  - scripts/**
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-check-built
    kind: hard
    why: corrects the check that this node extends
---

# A form action gets the clicked button in Chrome 111

## Goal

A form with a `$action` sends the name and the value of the button that submitted it in every supported browser, and `check:browsers` finds gaps of this kind.

## Context

- Found by the review of the whole story (2026-12-26). `packages/brumate/src/runtime/rpc.ts:203` calls `new FormData(form, submitter)`. The second argument came in Chrome and Edge 112 (Firefox 111, Safari 16.4). Chrome 111 ignores it without an error.
- Run in Chromium 111.0.5563.0: a form with `<input name=a value=1>` and `<button name=op value=delete>` gives `[["a","1"]]`. A server function behind a "save" and a "delete" button cannot tell them apart. A post without scripts does send `op`.
- The bug is also on `main`.
- `check:browsers` reports nothing: it does not look at the arguments of a constructor or a method, or at the keys of an options object. MDN's data has entries for many of them, such as `api.FormData.FormData.submitter`.
- An entry list that native code builds has the button at its place in the order of the form, and an image button sends `name.x` and `name.y`. The result in Chrome 111 must equal the native one in the current Chrome, or `outcome.md` names the difference and why nobody meets it.
- Small leftovers of the same review: `runtime/view-transitions.ts:160-161` adds `?.` though both callers already test for the function. `updates.ts:1151-1154` handles a missing `Symbol.dispose` and still reads `value[Symbol.asyncDispose]` beside it.

## Acceptance

- [ ] In Chromium 111 (`pnpm e2e --chrome 111`) and in the current Chrome, a form with two named buttons sends the clicked one. A test covers it in both, and fails on the base in 111.
- [ ] A unit test compares the entries of the fallback with the native ones: a button without a name, a button with `form=`, a disabled field, a name used twice, a file, an image button, no submitter.
- [ ] `check:browsers` reports `new FormData(form, submitter)` without a guard. The runtime and `@brumate/ui` are searched for other arguments and options that a supported browser lacks, and `outcome.md` lists what was looked at.
- [ ] The gzip size of `todos` is in `outcome.md`.
- [ ] A changeset (patch).
