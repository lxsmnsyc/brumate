---
id: cookies-prototype-names
title: parseCookies keeps a cookie named like an Object.prototype member
status: todo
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
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter brumate test property/request/codecs
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/cookies.ts
  - packages/brumate/test/property/request/codecs.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-request-handling
    kind: hard
    why: its it.fails test pins the bug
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
