---
id: children-end-block
title: Children that end in a block show current values
status: done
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
verify: pnpm --filter brumate test children
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
spent: 1493033
owns:
  - packages/brumate/src/plan.ts
  - packages/brumate/src/ast.ts
  - packages/brumate/src/parser.ts
  - packages/brumate/src/codegen/**
  - packages/brumate/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# Children that end in a block show current values

## Goal

Children of a component show the current values when the component inserts them again, also when the last child is a block.

## Context

Found by `portal-leftovers` (2026-12-27). `main` has the bug too.

- `Host` has `#if (open) { {children} }`, and the page has `<Host open=(a)>#portal { {count} }</Host>`. Open, close, change `count`, open: the old value shows. With an element after the block, such as `<br />`, the new value shows.
- Cause to check: `checkExports` and `clientState` in `plan.ts`, and two places in `codegen/client.ts` (near lines 420 and 2120), take `node.children.at(-1)!.end` as the end of the children. The `end` of a block is before its body, so what the body reads is not counted, and the children pass no export.
- All four places need one function for the range of the children. A block with `else`, `#catch` or an empty branch after its body has more than one body.

## Acceptance

- [ ] A test for each kind of block as the last child (`#if` with `else`, `#for` with `#empty`, `#switch`, `#key`, `#try`, `#loading`, `#defer`, `#portal`, `#head`, `#offscreen`), for a component and a dynamic tag, on a page from the server and in markup from the browser. Those with the bug fail before the fix.
- [ ] Children whose last block reads something with no slot, such as a `#template` that reads a const, do not start to crash: they pass no export, as other children do.
- [ ] Every snapshot change is explained. The gzip size of `todos` is in `outcome.md`.
- [ ] A changeset (patch).

## Sizing

S: one range, used in four places. The risk is medium because more children get an export.
