# Log: loading-reopen

## Base proof (2026-12-16)

- base: `472ba400` (origin/release/0.10.1), `pnpm vitest run test/resume.test.ts --testTimeout=20000 -t "opens while its memo loads or holds"` in `packages/brumate`.
- result: 6 failed, 0 passed. The new fixture is `test/render/loadingReopen.brm`; the tests are in `describe('a block that opens while its memo loads or holds an error')` of `test/resume.test.ts`.
  - opens while the memo loads: `.fallback` is empty (the old body `ada1` shows). Fails.
  - opens while the memo holds an error: `.caught` is empty, the error goes to `brumate:error`. Fails.
  - reset renders the body while the memo loads: `.fallback` is empty. Fails.
  - the three pins 1a-1c (first load settles while latest pending; latest settles first; replaced first load rejects) use the same setup, an open while the memo loads, so on the base they fail at the setup step (no fallback), not at their own check. They pass after the fix.

## Fix

- `waits.ts` `countLoads` follows the slot of a memo that still loads (`findLoading`, `followLoading`), not the promise that the render read.
- `codegen/client.ts` `prologue` and `codegen/markup.ts` `emitTryNodes`: the read of a memo that only the body of a `#try` makes goes inside the body function, so a held error throws inside the `#try`.
- After the fix: the same command, 6 passed. `pnpm --filter brumate test`: 131 files, 3928 passed, 1 expected fail, no snapshot change.

## Review round (2026-12-16), rebased onto 26e53547

- `countLoads(id, values, memos)`: the compiler passes a memo with a slot as `[scope, slot]`, so the call names no local variable (fixes the ReferenceError of a memo that only a `#try` reads, inside an enclosing `#loading` body) and the runtime follows the slot, not the value (fixes two pending slots with the same old primitive). A memo with no slot is still passed by value. The runtime resolves the slot after the render when the render has not set the slots yet (the render module sets them after the body).
- `prologue`: each `#try` body that reads a memo declares it in the body; the outer read stays only for reads outside every `#try`.
- New tests on the previous commit (3f503380 rebased as 6e1ea744): nested `#try` in `#loading` fails (ReferenceError), two sibling `#try` fails, same-value probe fails; all pass now.
- Snapshots: `render/todos`, `search`, `doubler`, `memos` change only in the `countLoads` line (`[doubled]` becomes `[], [[$$s1, 1]]`).
