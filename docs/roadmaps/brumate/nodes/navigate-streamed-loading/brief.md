---
id: navigate-streamed-loading
title: Client navigation to a page with a streamed loading block shows its body
status: done
spent: 371823
priority: must
type: fix
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test navigate
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/runtime/navigate.ts
  - packages/brumate/src/runtime/client-routes.ts
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/runtime/boot.ts
  - packages/brumate/src/runtime/client/resume.ts
  - packages/brumate/test/**
  - e2e/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: restart-before-core
    kind: hard
    why: changes the same code of the loader
---

# Client navigation to a page with a streamed loading block shows its body

## Goal

A client navigation that keeps a layout, to a route with a `#loading` that the server streams, shows the fallback and then the body, as a direct load does.

## Context

- Found by the worker of `streamed-fallback-cleanup` in Chrome 159 with a production build of a small three-route app (2026-12-27), on `release/0.11` before that node. The page keeps its fallback, and the console shows `Error: The page stopped loading before this part arrived`. It happens without `#portal`, without the hover prefetch and with the CSP off. The cause is not known.
- The server renders in order, and does not stream, for a user agent that it takes for a bot, such as a headless browser. A test needs a desktop user agent, which may be why no e2e step shows the bug.
- Find the cause before the fix. Rule out a fault of the probe app first: check an example that streams, such as one in `examples/`.
- Check whether `main` (0.10.1) has it.

## Acceptance

- [ ] `outcome.md` names the cause at file and line, with proof, and says whether 0.10.1 has it.
- [ ] Tests navigate to a page with one `#loading`, two that settle in reverse order, a nested one, and one whose promise rejects, and back again before the body arrived. They fail before the fix.
- [ ] A real browser shows the body after a navigation, with a production build and a desktop user agent. An e2e step covers it.
- [ ] A changeset (patch), and the gzip size of `todos` on base and branch.
