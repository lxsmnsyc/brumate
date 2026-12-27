---
id: simplify-scan
title: Scan for removable code and list candidates with line counts
status: done
spent: 430000
priority: must
type: chore
story: simplify
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
size: S
risk: low
spike: false
verify: `pnpm --filter brumate coverage` still passes and prints the report for all of `src`.
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-09
owns:
  - packages/brumate/vitest.config.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Scan for removable code and list candidates with line counts

## Goal

List the code that no test runs, the exports nothing imports, the logic written twice and the paths left by no-client-html, with line counts per file, so each area node starts from a list. Change no source file except the coverage config. Behavior is fixed by the checks below, not by the code.

## Context

- Source: story [simplify](../simplify/brief.md): delete as much code as possible without changing behavior (the maintainer, 2026-12-06). Half the codebase was a figure, not a target.
- Coverage: `pnpm --filter brumate coverage` includes only `src/runtime/**`. A run on 2026-12-09 with `--coverage.include='src/**'` took 2 minutes and passed 3846 tests: 25240 of 27602 executable lines covered (91.4%), so 2.4k lines are never run. Largest gaps: `vite.ts` 230, `runtime/testing.ts` 245, `runtime/server.ts` 116, `analyze.ts` 116, `check.ts` 108, `cli.ts` 99 (run only by e2e), `modules.ts` 84, `runtime/devtools.ts` 65, `runtime/boot.ts` 61. Lines that only e2e runs are not dead: list them apart.
- Unused exports: `npx knip --workspace packages/brumate --include exports` lists 37 in `src` (for example `runtime/produce.ts` five, `runtime/client/waits.ts` five, devtools-panel a dozen). knip needs no new dependency when run through `npx`.
- Leftovers: `HAS_CLIENT_HTML`, `holdPlace`, `placed`, the `<!--f` parse and lazy indexing remain on purpose after no-client-html (see its outcome) for a `#loading` body and bodies that `cloneLines` refuses. Check whether a test or sample still reaches them.
- Twice: same-named helpers in several files (`calleeName`, `hasUseServer`, `isFunction`, `importSource`, `callsTemplate`, `isWithinAny`, `isThenable`, `isFile`, `isIndex`, `isBlob`, `noop`, `identity`).

## Acceptance

- [ ] `nodes/simplify-scan/candidates.md` lists every candidate with its file, line count and evidence, grouped by the area nodes of the story.
- [ ] Coverage covers all of `src`, takes under 10 minutes and passes: `pnpm --filter brumate coverage`.
- [ ] No source file changed, no dependency added.
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`

## Sizing

S: read-only analysis plus one config line.

## Notes for the worker

- Write the list to `nodes/simplify-scan/candidates.md`: one table per area node below (file, symbol or range, lines, evidence: coverage, knip, grep, why it is safe or what test would prove it), sorted by lines.
- Do not delete anything. Do not add a dependency.
- Delete code that no behavior reaches. Do not change a public export, an error code, the page format or the output of the compiler. If a deletion needs one of those, leave the code and note it in `outcome.md`.
- A deletion that a test cannot show safe needs a new test first (the `invariants` story has the harness), or stays.
- No changeset: no user-visible change.
- Prose and TypeScript follow the plain-writing and ts-style skills.
