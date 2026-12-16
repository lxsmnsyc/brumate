# Log: stream-child-before-parent

## Proof on the base

- Base: 59bb0e69 (`fix/stream-child-before-parent`, on `release/0.10.1`).
- Test: `sends the template of a #loading body after the template of the body that holds its marker` in `packages/brumate/test/render.test.ts`, fixture `test/render/streamChildFirst.brm`.
- Command: `npx vitest run test/render.test.ts -t "streamed body"` in `packages/brumate`.
- Result before the fix: 1 failed. The template `b-l="0.0.0"` came before `b-l="0.0"` in the stream (index 392 against 1950).
- Result after the fix: 1 passed.

## Cause

`register` in `runtime/server.ts` sent each `#loading` body when its render settled. A body inside another streamed body can settle first. Its swap then ran before the template of the body around it, which holds its marker.

## Fix

Each boundary knows the boundary that renders it (`parent`) and has a `sent` promise that settles when the stream sends or skips it. The stream waits for `parent.sent` before it sends the child.
