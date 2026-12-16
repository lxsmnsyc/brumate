---
id: release-0.10.1
title: Release brumate 0.10.1
pr: 552
status: active
priority: must
type: release
story:
early: false
outline: false
milestone: 0.10.1
target: main
ship: auto
land: direct
from: release/0.10.1
size: S
risk: low
spike: false
hypothesis:
verify: 
exclusive: []
fulfilled_by:
gate: true
added: 2026-12-16
owns: []
shared: 
  - .changeset/*.md
  - packages/*/package.json
  - packages/*/CHANGELOG.md
reserves: []
provides: []
depends_on:
  - on: await-callbacks-after-swap
    kind: hard
    why: a fix of 0.10.1
  - on: batch-limit-nan
    kind: hard
    why: a fix of 0.10.1
  - on: cache-revalidate-running
    kind: hard
    why: a fix of 0.10.1
  - on: compile-script-syntax-codes
    kind: hard
    why: a fix of 0.10.1
  - on: cookies-prototype-names
    kind: hard
    why: a fix of 0.10.1
  - on: devtools-decode-shape
    kind: hard
    why: a fix of 0.10.1
  - on: error-state-fields
    kind: hard
    why: a fix of 0.10.1
  - on: fix-attr-spread-update-order
    kind: hard
    why: a fix of 0.10.1
  - on: fix-await-memo-read-in-memo
    kind: hard
    why: a fix of 0.10.1
  - on: fix-await-memo-wait-slot
    kind: hard
    why: a fix of 0.10.1
  - on: fix-await-split-hoisted-function
    kind: hard
    why: a fix of 0.10.1
  - on: fix-call-load-rejection
    kind: hard
    why: a fix of 0.10.1
  - on: fix-settle-reentrancy
    kind: hard
    why: a fix of 0.10.1
  - on: fix-spread-props-server-keys
    kind: hard
    why: a fix of 0.10.1
  - on: for-repeated-key-update
    kind: hard
    why: a fix of 0.10.1
  - on: held-error-reset-resume
    kind: hard
    why: a fix of 0.10.1
  - on: in-order-catch
    kind: hard
    why: a fix of 0.10.1
  - on: loading-reopen
    kind: hard
    why: a fix of 0.10.1
  - on: offscreen-hidden-text
    kind: hard
    why: a fix of 0.10.1
  - on: rate-limit-edge-race
    kind: hard
    why: a fix of 0.10.1
  - on: rate-limit-key-separator
    kind: hard
    why: a fix of 0.10.1
  - on: scope-static-component-leak
    kind: hard
    why: a fix of 0.10.1
  - on: set-owner-on-throw
    kind: hard
    why: a fix of 0.10.1
  - on: state-cycle-key-order
    kind: hard
    why: a fix of 0.10.1
  - on: stream-child-before-parent
    kind: hard
    why: a fix of 0.10.1
  - on: try-binding-catch
    kind: hard
    why: a fix of 0.10.1
  - on: ui-color-nonfinite-input
    kind: hard
    why: a fix of 0.10.1
  - on: ui-token-tokenize-normalize-first
    kind: hard
    why: a fix of 0.10.1
---

# Release brumate 0.10.1

## Goal

brumate 0.10.1 (and @brumate/ui, if its fixes land) is published with the fixes found by the invariants story whose bugs are on `main`.

## Steps

1. When every fix has landed on `release/0.10.1`, run the full check there: `pnpm build && pnpm test`, `pnpm lint && pnpm format:check && pnpm typecheck`, `pnpm --filter website check:samples`, `pnpm --filter website test && pnpm --filter website build`, `pnpm e2e`.
2. Open the promotion PR `release/0.10.1` -> `main` for the maintainer, with the checks and the list of fixes in its body.
3. After it merges, hand off the Version Packages PR. The publish job needs the maintainer's approval of its environment.
4. Merge `main` into `release/0.11` and `release/0.11` into `feat/invariants`. On `feat/invariants`, turn each `it.fails` pin whose bug the patch fixed into a plain `it`, and check the property passes.
