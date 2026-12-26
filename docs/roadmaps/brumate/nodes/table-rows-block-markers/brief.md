---
id: table-rows-block-markers
title: A compile error for table parts the HTML parser wraps
status: done
spent: 294662
priority: must
type: fix
story: invariants
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/template-markers nesting
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/nesting.ts
  - packages/brumate/src/error-catalog.ts
  - packages/brumate/test/error-codes.json
  - packages/brumate/skills/brumate/references/errors.md
  - website/docs/errors.md
  - packages/brumate/test/nesting.test.ts
  - packages/brumate/test/property/template-markers/pages.test.ts
  - e2e/**
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-template-markers
    kind: hard
    why: its it.fails test pins the bug
---

# A compile error for table parts the HTML parser wraps

## Goal

Markup that the HTML parser repairs by adding a wrapper is a compile error, so a block's start and end markers always land in one parent. Authors write the `<tbody>`, `<tr>` or `<colgroup>` themselves.

## Context

- Found by invariants-template-markers (2026-12-16), confirmed by a fresh review with spec-compliant parse5 7.3. `<table>#if (f) {} #else {<tr></tr>}</table>` renders `<table><!--b1:12:1--><tr></tr><!--/b--></table>`; the parser gives `<table><!--b1:12:1--><tbody><tr></tr><!--/b--></tbody></table>`, so `rangeEnd` throws "Missing end marker". Chrome follows the same spec. No warning today. Common markup: a `#for` of `<tr>` straight in `<table>`.
- Chosen fix: a compile error, as Svelte 5 does (`node_invalid_placement`). Not chosen: the compiler adding the wrapper (an empty block leaves an orphan `<tbody>`, and CSS like `table > tr` changes meaning); moving markers (the start marker's place depends on whether a row exists).
- BRM185 (`src/error-catalog.ts`, logic in `src/nesting.ts`) covers parser repairs decided by the parent tag, but `TABLE_CHILDREN` allows `tr`, `td`, `th` and `col` where the parser implies a wrapper. Either extend BRM185 when its message fits, or add a new code whose message names the implied element (for example "<tr> needs a <tbody> around it: the HTML parser adds one"). Never change the meaning of an existing code; follow the steps for a new code in `docs/architecture/where-to-start.md`.
- Pairs to cover: `table` > `tr`, `td`, `th` (implies `tbody`, `tr`), `col` (implies `colgroup`); `tbody`/`thead`/`tfoot` > `td`, `th` (implies `tr`). Also missed by BRM185 today: `td`/`th` in `td`/`th`, `tr`/`tbody` in `td`, `option` in `option`, `optgroup` in `option`, `select` in `select`, `rt`/`rp` closing. Check each against the HTML spec parser (parse5) before adding it. `select` > `option` in a block keeps its markers and stays allowed.
- A component that returns `<tr>` rendered straight in a table is not seen statically (`walk()` resets at components). Add a dev-server check like `paragraphComponents` if it is cheap; otherwise record it in `outcome.md`.
- Docs, examples, `website/docs` samples and `@brumate/ui` that write a bare `<tr>` in `<table>` must change; `pnpm --filter website check:samples` finds them. This breaks user code that compiled before: a minor changeset (0.x).
- Prove the bug first: the `it.fails` test in `property/template-markers/pages.test.ts` fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.

## Acceptance

- [ ] Each pair above that the parser repairs is a compile error with a message naming the implied element; tests in `nesting.test.ts` (or the error-code tests) cover each pair and the allowed `select` case.
- [ ] The `it.fails` pin in `pages.test.ts` becomes a test that the source is a compile error, plus cases for `<table>#for {<td>}` and `#if` of `<col>`.
- [ ] One e2e case in real Chrome: a page with `<table><tbody>#for (r of rows) {<tr>…</tr>}</tbody></table>` updates after a click with no `Missing end marker`.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm --filter website check:samples` pass.
- [ ] A minor changeset for `brumate`.
