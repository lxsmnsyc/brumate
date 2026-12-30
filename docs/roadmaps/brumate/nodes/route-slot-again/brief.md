---
id: route-slot-again
title: A layout can hide its route and show it again
status: active
priority: must
type: fix
early: false
outline: false
milestone: 0.11.0
target:
ship: pr
land: auto
from:
size: M
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test routes
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/brumate/src/runtime/navigate.ts
  - packages/brumate/src/runtime/client-routes.ts
  - packages/brumate/src/runtime/route-render.ts
  - packages/brumate/src/runtime/server.ts
  - packages/brumate/src/runtime/client/**
  - packages/brumate/src/codegen/**
  - packages/brumate/test/**
  - e2e/**
  - examples/**
  - website/docs/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: navigation-layout-context
    kind: hard
    why: both change how a slot finds its route in client-routes.ts and route-render.ts
  - on: children-end-block
    kind: hard
    why: it changes how children render again
---

# A layout can hide its route and show it again

## Goal

A layout, or a component around `{children}` in it, can hide the route in a block and show it again. The route is back, works, and is the route of the current URL.

## Context

Confirmed in Chrome in a production build of the 0.11 batch (2026-12-27), after a full load and after a navigation:

- `#if (open) { {children} }` in a layout: close and open again, and the area is empty. The console shows no error.
- `#if (wide) { <main>{children}</main> } #else { <div>{children}</div> }`: a switch leaves the new branch empty.

`route-render.ts` passes each slot as a `lazy` value, and the page state holds `{}` for it. When the block closes, it destroys the route, and the browser has nothing to render when it opens again. The live children of `children-end-block` do not help, because the closure of a slot is on the server.

Rules that hold already: a closed block destroys its components and runs their cleanups, and a block that opens makes fresh ones (Solid and Svelte do the same). The loader can load a page with `fetch` and put a route in its slot.

## Design to check

When a slot shows again and its route is gone, the loader gets the route of the current URL from the server, as a navigation does, and puts it in the slot. The state of the route starts fresh. Look at these first, and write the answers in `outcome.md`:

- Does the same request as a navigation work, with only the slot to fill? A prefetched page may answer it.
- What shows while it loads? A navigation keeps the old page. Here there is none, so the area is empty, or it shows the pending markup when the route has some.
- Keep the markup of the server and use it again only if it can not be old. If it can, do not.
- A navigation while the slot is hidden: today that loads the page in full. The slot could stay hidden, and the new route could load when it shows.

If the design needs new syntax or a new public API, stop and write a proposal in `docs/proposals.md`.

## Acceptance

- [ ] Tests for both pages above, after a full load and after a navigation, with the `#if` in the layout and in a component of it, for a named slot, in a `#key`, and for a slot closed and opened quickly several times. Each fails before the fix.
- [ ] The route finds the contexts of its layout, its `$client` and `$effect` code runs again, and the cleanups of the old one ran once.
- [ ] A slot that is closed at the first load and opens later shows its route.
- [ ] A load that fails goes to the error handling that a navigation has.
- [ ] An e2e step in a production build.
- [ ] The core does not grow for apps without routes. Sizes are in `outcome.md`.
- [ ] The docs of layouts say what happens to the state of a route that is hidden.
- [ ] A changeset (patch).

## Sizing

M. The load exists, and the moment when a slot shows is new.
