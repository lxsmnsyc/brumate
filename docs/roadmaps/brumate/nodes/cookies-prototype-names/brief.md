---
id: cookies-prototype-names
title: parseCookies keeps a cookie named like an Object.prototype member
status: done
spent: 53795
priority: must
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: auto
land: direct
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/cookies.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# parseCookies keeps a cookie named like an Object.prototype member

## Goal

`parseCookies` reads every cookie of the header, also one named `toString`, `constructor`, `hasOwnProperty` or another member of `Object.prototype`, and a missing cookie of such a name reads as `undefined`, not as the inherited function.

## Context

- Found by invariants-request-handling (2026-12-16), confirmed by a fresh review. `runtime/cookies.ts` about line 31 tests `name in result` on `{}`, so a header `toString=x` gives `{}` while `serializeCookie` and `setCookie` accept the name. `__proto__` must stay dropped.
- Fix: a null-prototype result (`Object.create(null)`) or `Object.hasOwn`. Pick the one that keeps the public type of the result the same.
- Prove the bug first: the `it.fails` test "reads back a cookie whose name is a member of Object.prototype" in `test/property/request/codecs.test.ts` fails as a plain `it` on `feat/invariants`. Record command, commit and result in `log.md`.

## Acceptance

- [ ] The `it.fails` test is a passing `it`, and a test shows `__proto__` is still dropped.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
