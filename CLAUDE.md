# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

brumate is a component language (`.brm` files) and a compiler for web apps that resume instead of hydrating. The server renders HTML plus serialized state; the browser runs no component function, reads the state, and loads handler code from tables of update functions that the compiler wrote. The reactive graph is built once at compile time, and the client runtime records no subscriptions.

Read [docs/architecture.md](docs/architecture.md) first. It links [docs/architecture/brumate-package.md](docs/architecture/brumate-package.md) (one table per area of `packages/brumate/src`) and [docs/architecture/where-to-start.md](docs/architecture/where-to-start.md) (files and tests for each common change: new compile error, codegen change, runtime helper, `@brumate/ui` part, docs page). Do not duplicate those here; follow them.

## Commands

Node 22+, pnpm 12. Run from the repo root.

```bash
pnpm install
pnpm build                     # builds packages/*; required before examples, website, editor packages
pnpm test                      # packages/* and examples/*
pnpm --filter brumate test     # one package; append a file name to run one file
pnpm --filter brumate test resume.test.ts -u   # update snapshots of one file
pnpm lint && pnpm format:check && pnpm typecheck   # fast check; safe in parallel worktrees
pnpm --filter website check:samples   # every live docs sample compiles without warnings
pnpm --filter website test && pnpm --filter website build
pnpm e2e                       # real Chrome; e2e/README.md has options, e.g. --only ui,website
pnpm bench --only brumate --scenario todos   # size/speed check for core changes; run alone
```

Before a push run `oxlint`, the root `oxfmt --check` and `pnpm typecheck`. CI (`.github/workflows/test.yml`) skips drafts and `docs/**`, and runs build, lint, format:check, typecheck, test, website check:samples/test/build. `e2e` and `bench` never run in CI.

Build rules:

- Tests in `packages/brumate` and `packages/ui` alias `brumate/*` to source (`vitest.config.ts`), so they need no build.
- Examples, the website, `@brumate/tsc`, the language server and the VS Code extension import `brumate/dist`. Run `pnpm build` after changing `packages/brumate`, or they test stale code (also true for size measurements).

## Architecture

Workspace: `packages/brumate` (compiler, Vite plugin, server and client runtimes), `packages/ui` (`@brumate/ui`, components written in `.brm`), editor packages (`language-core`, `typescript-plugin`, `language-server`, `tsc`, `vscode`), `examples/*`, `website` (docs in `website/docs`, ui docs in `website/ui`), `e2e`, `benchmarks/*` (brumate vs Qwik 1/2 and Marko 6).

Compiler pipeline, driven by `packages/brumate/src/compile.ts`: modules (`.brm.ts` reactive modules, package components) → parse (`parser.ts`, scripts via oxc) → compile-time functions (`macros.ts`, `$signal` etc. found by import from `brumate/signals`) → analyze (`analyze.ts`, scopes and reads/writes) → graph (`graph.ts`, client roots, live nodes; `project.ts` for props across files) → plan (`plan.ts`, scope IDs, anchors, entry/parts/shared split) → codegen. Each `.brm` file has three outputs: server module (`codegen/server.ts`), client module (`codegen/client.ts`), render module (`codegen/render.ts`), served by the Vite plugin (`src/vite.ts`) under `?brumate-server`, `?brumate-client`, `?brumate-render`. Data between stages is in [docs/ir.md](docs/ir.md); grammar in [docs/grammar.md](docs/grammar.md).

Runtimes:

- Server: `src/runtime/server.ts` (large; rendering, memos, streaming `#loading`/`#defer`, state records via seroval, request handling, routes). Compiled server code calls helpers as `$$b.<name>`.
- Client: `src/runtime/boot.ts`, `src/runtime/client.ts` and `src/runtime/client/*`. Size is a requirement: each helper is its own export so unused ones drop; optional features hide behind build flags in `src/runtime/features.ts` and `src/features.ts`. The header of `runtime/client.ts` gives the allowed import order between `client/*` modules. Report the gzip size of `todos` for core changes (budget within 0.3 kB; baseline in [docs/performance.md](docs/performance.md)). `boot.ts` keeps arrow functions and Array methods on purpose because they gzip smaller; do not restyle it.
- The server and client must agree on the page format (state records, `g` tables, markers). A format change touches `runtime/client/resume.ts` and `website/docs/page-format.md`.

Editor chain: `toTypeScript` in `src/check.ts` turns `.brm` into mapped TypeScript → `@brumate/language-core` (Volar plugin) → TS plugin, language server, `brumate-tsc` (uses the TypeScript 6 API as `typescript-api`, since TypeScript 7 has none).

Compile errors: each code `BRMnnn` lives in `src/error-catalog.ts`. Never change or reuse a code. Adding one also updates `test/error-codes.json` and the skill's `references/errors.md` via `UPDATE_SKILL=1` runs, plus `website/docs/errors.md` (steps in where-to-start.md).

Tests: snapshot-heavy. `test/fixtures/*.brm` snapshot each stage; `test/render/*.brm` snapshot modules, HTML and state; `resume.test.ts` resumes the HTML in happy-dom and fires events. Review every snapshot diff; an unexplained diff is a bug. happy-dom misses layout, so UI work also needs `pnpm e2e` or a real browser. The `packages/ui` suite is large and load-sensitive; do not loop suites to chase rare flakes.

## Writing `.brm` code

Use the `brumate` skill (`packages/brumate/skills/brumate`, linked from `.claude/skills`) when creating or editing `.brm` files or reading compiler errors.

## Decisions, roadmap and process

- [docs/decisions.md](docs/decisions.md) is binding. Check it before proposing syntax or API changes; [docs/proposals.md](docs/proposals.md) holds undecided ideas.
- The roadmap is `docs/roadmaps/brumate` (`GOAL.md`, `nodes/<id>/`). Workers follow `docs/roadmaps/brumate/CLAUDE.md`.
- Target branches: the frontmatter of `docs/roadmaps/brumate/GOAL.md` names them (each minor has `release/<major>.<minor>`, cut from `main`, promoted to `main` by PR). The "Branches" section of README.md that mentions `next` is out of date. Bug fixes for `main` branch from `main` in a separate PR.
- PRs: one concern each, opened as drafts until a clean review and passing local checks.
- Changesets: a user-visible change needs a `.changeset/` file. Packages are 0.x, so a breaking change is a minor bump, with no deprecation period. Docs and chores need none.
- Prose (commits, PRs, docs, comments) follows the plain-writing skill: short factual sentences, no metaphors, no em-dashes. TypeScript follows the ts-style skill (`for...of`, function declarations, comments on steps), except `boot.ts`.
- `@brumate/ui` is MIT. Do not name or claim to port other component libraries in its code or docs.
