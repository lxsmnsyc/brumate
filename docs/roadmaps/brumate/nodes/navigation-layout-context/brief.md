---
id: navigation-layout-context
title: A route finds the contexts of its layout after a navigation
status: done
priority: must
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
verify: pnpm --filter brumate test navigat
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
spent: 1720182
owns:
  - packages/brumate/src/runtime/navigate.ts
  - packages/brumate/src/runtime/client-routes.ts
  - packages/brumate/src/runtime/client/resume.ts
  - packages/brumate/test/**
  - e2e/**
  - .changeset/**
shared:
  - website/docs/page-format.md
reserves: []
provides: []
depends_on: []
---

# A route finds the contexts of its layout after a navigation

## Goal

After a client navigation that keeps a layout, the new route is connected to that layout. It finds the contexts that a component around `{children}` provides, and shows their current values. The navigation logs no error.

## Context

Found by the review of `simplify-ui-rest` and proven on `main`, on the 0.11 batch and on `fix/portal-leftovers` (2026-12-27), in production builds in Chrome. It needs no portal and no `@brumate/ui`. In `examples/ui`, which has `ColorScheme` around its pages, every navigation is affected.

Smallest page: the layout is `<Frame>{children}</Frame>`. `Frame` renders `<html>` and `<div>{children}</div>`, has a button that changes `word`, calls `$client(fn, 'load')`, and sets a context to `$toStore($memo({ text: word }))`. The index route has a child that shows `$store($getContext(Word)).text`. Load `/`, change the word, go to another route and back: the old word shows, and a change does nothing. The console has `The context … has no provider above this component`.

There are two causes, under `packages/brumate/src/runtime/`:

1. `client-routes.ts`, `routeRecord`: the record of a new route has the scope that holds it (`t`) with the ID that the server gave it in this response. `p` and `o` are changed to the IDs of the kept layout, and `t` is not. The alias of `navigate.ts` knows only the IDs of layouts and roots, not of the component that holds the slot. So `scope.t` is undefined in `client/resume.ts`, and the lookup of a context passes the provider.
2. `navigate.ts`, `updateHead`: the head of the response has `<template b-client="load=…">` of the kept layout with a new scope ID. It looks new, so it is added and runs for a scope that is not there: `TypeError: Cannot read properties of undefined (reading 'gone')`.

A probe fixed both in 9 lines, but it is not the final fix. It gave the holder of each dropped root to the new root in the same place by order, tried with one slot only, and it skipped each `b-client` template of the head, also one of the new route.

## Acceptance

- [ ] A test for the page above, by a link, by `navigate()`, and by back and forward. It fails before the fix. The value is right after the navigation and after the next change.
- [ ] Also: nested layouts with a provider in each, named slots (`@name` folders) where each slot is in another component, a layout that shows `{children}` in an `#if`, a slot in a `#for` row, a redirect, a route that streams, a navigation that starts while another runs, an error page, and a prefetched page.
- [ ] A `$client(…, 'load')` callback of the new route in the head runs once, also with `<html>` in the layout. One of the kept layout does not run again.
- [ ] No console error in a production build of `examples/ui` in Chrome when going through three routes and back. An e2e step covers it.
- [ ] The gzip size of `todos` does not grow. The size of the navigation chunk before and after is in `outcome.md`.
- [ ] A changeset (patch). A note in `outcome.md` says which release has the bug first.

## Sizing

S. Cases of the slots are most of the work.
