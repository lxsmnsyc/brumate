---
id: simplify
title: Simplify: trim as much code as the tests allow
status: active
priority: must
type: story
outline: false
milestone: 0.11.0
target:
from:
size: L
spike: false
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-06
owns: []
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants
    kind: hard
    why: its property tests guard the deletions
---

# Simplify: trim as much code as the tests allow

## Goal

Delete as much code as possible without changing behavior. Half of the codebase was the maintainer's figure, not a target (2026-12-06): this is a simplification goal.

## Context

- Size on 2026-12-06: `packages/brumate/src` 70k lines, `packages/ui/src` 28k. Largest files: `runtime/server.ts` 4.7k, `codegen/markup.ts` 3.8k, `analyze.ts` 3.5k, `vite.ts` 3.3k.
- Start with a scan: code no test runs (the coverage script), unused exports, the same logic written twice in the server and client codegen, and paths left after no-client-html.
- "Without breaking anything": the full `pnpm test`, e2e, website samples and the todos bench stay the same. The outcome records the lines removed per package.

- Survey on 2026-12-09 (read only):
  - Coverage: `pnpm --filter brumate coverage` takes 2 minutes but counts only `src/runtime/**`. With `--coverage.include='src/**'`, 25240 of 27602 executable lines run (91.4%). The 2.4k lines no test runs are the ceiling for a pure dead-code sweep, and part of them run only in e2e (`cli.ts`, `vite.ts`, `testing.ts`).
  - Unused exports: `npx knip` lists 37 in `packages/brumate/src` (about 150 lines when deleted), none in files. It needs no new dependency.
  - Left after no-client-html: `HAS_CLIENT_HTML`, `holdPlace`, `placed` and the `<!--f` parse stay for a `#loading` body and bodies `cloneLines` refuses. fixed-walks found no gain and changed no code.
  - Written twice: small helpers (`calleeName`, `hasUseServer`, `isFunction`, `isThenable`, `isFile`, `callsTemplate`), and likely the walks that `codegen/markup.ts` writes for server, render and client.
  - Estimated removable lines: runtime/client 300 to 500, runtime/server 400 to 800, other runtime 250 to 500, devtools 150 to 400, codegen/markup 300 to 700, other codegen 150 to 400, analyze 250 to 600, other compiler 150 to 400, vite 200 to 500, editor tooling 100 to 300, ui 850 to 2000. Total about 3.1k to 7.1k lines of 98k, so far below half. Dead code alone gives about 1.5k; the rest needs dedupe by hand.
- Children: `simplify-scan` first, then one node per area with disjoint owned paths (each hot file has one owner): `simplify-client-runtime`, `simplify-server-runtime`, `simplify-runtime-rest`, `simplify-devtools`, `simplify-codegen-markup`, `simplify-codegen-client`, `simplify-analyze`, `simplify-compiler-modules`, `simplify-vite`, `simplify-editor-tooling`, `simplify-ui-collections`, `simplify-ui-color-date`, `simplify-ui-rest`, and `simplify-sweep` last for what two areas shared.
- Every child depends on the story `invariants` (hard) through its own area: server and client runtime on the resume, update-order and block-machine tests; analyze and the codegens on the scope-lifetime, template-marker and compiler-stage tests. Link the exact child ids once they are final.
- Public API stays as it is (the maintainer: behavior does not change). An unused export that is public (a `package.json` subpath, a `@brumate/ui` part) is not removed here; propose it as a breaking change in its own node.
- Behavior is fixed by the checks below, and an area node may not change an error code, the page format or compiler output.
- Scan on 2026-12-27: about 1.65k lines can go, not 3.1k to 7.1k. The area nodes are now `simplify-codegen-markup` (all of codegen), `simplify-devtools`, `simplify-ui-collections`, `simplify-ui-color-date`, `simplify-ui-rest` and `simplify-sweep`, which takes the small areas. The other eight are dropped.

## Acceptance

- [ ] Each child records its lines removed in its `outcome.md`; `simplify-sweep` totals them per package against the base of the story.
- [ ] `pnpm test`, `pnpm e2e` and `pnpm --filter website check:samples` give the same result as on the base commit.
- [ ] Every snapshot diff is explained.
- [ ] The todos bench (`pnpm bench --only brumate --scenario todos`) size is recorded, not gated.
- [ ] Fast check passes: `pnpm lint && pnpm format:check && pnpm typecheck`
