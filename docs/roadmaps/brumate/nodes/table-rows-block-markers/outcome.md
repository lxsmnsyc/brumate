# Outcome: table-rows-block-markers

## Built

- New compile error BRM219: a `<tr>`, `<td>`, `<th>` or `<col>` straight in a `<table>`, and a `<td>` or `<th>` straight in a `<tbody>`, `<thead>` or `<tfoot>`. The message names the element the parser adds. `impliedWrapper` and `impliedMessage` in `packages/brumate/src/nesting.ts`.
- BRM185 also reports: a table part in a `<td>`, `<th>` or `<caption>`; a non-`col` element in a `<colgroup>`; `<option>` or `<optgroup>` in an `<option>`; `<optgroup>` in an `<optgroup>`; `<select>` in a `<select>` (the search stops at a `<template>`); a ruby part in an `<rb>`, `<rt>` or `<rp>`, and `<rb>` or `<rtc>` in an `<rtc>`. The catalog message now ends in `{alternative}`: the cases that existed before keep their message byte for byte, and the new cases drop "or use a <span> or as="span"". Its explanation has two more sentences.
- `<option>` in `<select>`, also from a block, stays allowed.
- Tests in `test/nesting.test.ts`; the TPL-02 pin in `test/property/template-markers/pages.test.ts` is now a set of normal tests.
- e2e step in `e2e/suites/ui/table.mjs`; minor changeset `.changeset/table-parts-wrapped.md`.
- No bare table rows needed a change in examples, website samples, `@brumate/ui` or benchmarks.

## Proof

- base: 229a038e, TPL-02 changed from `it.fails` to `it`, `npx vitest run test/property/template-markers/pages.test.ts -t TPL-02` fails with "Start markers of b have no end in the same parent".
- branch: the same source is a compile error [BRM219]; with a `<tbody>` the markers stay in one parent. Both are tests in that file.

## Deviations

- `examples/ui/src/sections/TableSection.brm` (outside the owned paths) has a plain table with a `#for` of `<tr>` in a `<tbody>`. The e2e step needs a page with that shape; `TableBody` puts the rows in through `children`.

## Stubs left

- None.

## Gotchas

- A component that returns `<tr>` straight in a `<table>` (or `<td>` in a `<tbody>`) is not reported: the compile check stops at components. No dev-server check was added. It needs a new hint in `codegen/markup.ts` and a new check in `runtime/server.ts`, both outside the owned paths.
- The check reads only the direct parent for table parts. `<td><div><tr>` is not reported.
- `<select><option><p><option>` is still accepted, although the parser repairs it: the option rule reads only the direct parent.
- Content in a `<select>`: Chrome 159 keeps `<div>` and `<span>` and parse5 7.3 drops them, so they stay accepted.
- The parser drops table parts inside `<select>`, `<option>` and ruby parts (parse5), and moves an `<input>` without `type="hidden"` out of a `<table>`. These are not reported, as before.

## Proposed learnings

- A new parser nesting rule is compared with parse5 over every parent and child pair | hand lists missed `<rb>` | packages/brumate/src | yes

## Verification

- `pnpm --filter brumate test`: under load 153 failures in the differential and scope-lifetimes files; those files pass alone (differential 670/670, scope-lifetimes 5/5, 3 runs). All other 200 files pass.
- Tests of all other packages, examples and the website: pass.
- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm --filter website check:samples` (72 samples, 0 problems): pass.
- `node e2e/run.mjs --only ui`: 62 passed, in Chrome.
- The lines above on the full suite and e2e are from before the review fixes. After them: nesting, template-markers pages, skill, check-command and malformed tests (221 passed), `pnpm build`, lint, format:check, typecheck and check:samples pass. The full `brumate` suite with `--maxWorkers=3` passes after the rebase onto 447dc188: 206 files, 4325 tests, 1 expected failure, 2 skipped.
- No client runtime change, so no bench.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low. Code that compiled before can now fail to compile, which the changeset states.
