---
id: key-resume-equal
title: The first write to a key block of a resumed page keeps an equal body
status: done
spent: 416407
priority: should
type: fix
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
verify: pnpm --filter brumate test property/block-machines
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/brumate/src/runtime/client/branches.ts
  - packages/brumate/src/codegen/**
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
---

# The first write to a key block of a resumed page keeps an equal body

## Goal

`#key` renders its body again only when the key changes, also for the first write on a page that the server rendered.

## Context

- Found by `invariants-cover-gaps` (2026-12-26), inventory row BLK-02. A `#key` has no record of the key that the server rendered. On a resumed page the first write renders the body again, also when the key is equal, such as `#key (k % 2)` when `k` goes from 1 to 3. The body loses its state: signals, focus and the text of fields.
- An `it.fails` test in `test/property/block-machines/key.test.ts` pins it.
- Look at two ways: compute the old key at the first write from the values before the write, which sends nothing, or send the key in the page state, which costs bytes on each page with a `#key`. A dynamic tag has the same question and keeps its element (BLK-03): see how it does that.

## Acceptance

- [ ] The pin is a plain test, and a case shows that a signal inside the body keeps its value.
- [ ] A key that did change still renders the body again on the first write.
- [ ] `outcome.md` gives the bytes added to a page with a `#key`, and to `todos`.
- [ ] A changeset (patch).
