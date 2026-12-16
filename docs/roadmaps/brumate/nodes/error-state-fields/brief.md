---
id: error-state-fields
title: An error in the page state or an answer keeps only its class, name and message
status: done
spent: 368000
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
  - packages/brumate/src/runtime/serial.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# An error in the page state or an answer keeps only its class, name and message

## Goal

An `Error` that the server writes into the page state or into the answer of a server function reaches the browser with its class, name and message only, as `website/docs/reference-serialization.md` line 28 says: "The name and the message only. The stack trace stays on the server."

## Context

- Found by invariants-resume-roundtrip (RES-01, 2026-12-16). Input: a state slot that holds `Object.assign(new RangeError('m', { cause: new Error('c') }), { extra: 1 })`. Found: the resumed error has `cause` and `extra`. Expected: no own fields but `name` and `message`, no `cause`.
- Why it matters: a server error that wraps a database or HTTP error can carry a connection string, request headers or a token in `cause` or in its own fields. The page state is in the HTML that every visitor gets.
- seroval writes errors with their own properties and `cause`. The serial options in `src/runtime/serial.ts` leave out stacks only. Find every place that serializes for the browser (page state, `#loading` records, server function answers in `rpc.ts`, `stream.ts`) and make them use one rule, for example a seroval plugin for `Error` or a copy that keeps class, name and message.
- `AggregateError.errors`: decide from the docs row; document the result if it keeps them.
- Held memo errors in development (`heldError` in `runtime/server.ts`) send the whole error on purpose, as its comment says, for the dev dock. Keep that in development only, and say so in the docs row. Production must follow the docs.
- No advisory (the maintainer, 2026-12-16). Write the commit and changeset as a plain fix.

## Acceptance

- [ ] An example test resumes a page whose state holds an error with `cause` and an extra field, and the browser error has neither, in production mode. It fails on the base first.
- [ ] The same holds for an error returned or thrown by a server function call, if that path sends error fields.
- [ ] The docs row matches the behavior, including development.
- [ ] `pnpm --filter brumate test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `brumate`.
