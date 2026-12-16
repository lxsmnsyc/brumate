---
id: rate-limit-key-separator
title: Rate limit counters of different keys and targets never share a name
status: done
spent: 78521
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
risk: medium
spike: false
hypothesis:
verify: pnpm --filter brumate test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/brumate/src/runtime/rate-limit.ts
  - packages/brumate/test/rate-limit.test.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Rate limit counters of different keys and targets never share a name

## Goal

Two requests with a different key or target never count in the same rate limit counter.

## Context

- Found by invariants-server-services (2026-12-16). `check` in `src/runtime/rate-limit.ts` ~209 names the counter `${key} ${getTarget(event)}` and then `${name} ${bucket}`. Key `"a b"` with target `"c"` gives the same name as key `"a"` with target `"b c"`. A key from user input, such as a user name with a space, can then use up the limit of another user or of another target.
- Fix: build the name so it cannot collide, for example `JSON.stringify([key, target, bucket])`, or length prefixes. A custom `store` sees the new names; say so in the changeset if the docs describe the name format.
- rate-limit-edge-race owns the same file and waits for this node.
- No advisory (the maintainer, 2026-12-16). Write the commit and changeset as a plain fix.

## Acceptance

- [ ] An example test with the colliding pair above shows separate counts. It fails on the base first.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
