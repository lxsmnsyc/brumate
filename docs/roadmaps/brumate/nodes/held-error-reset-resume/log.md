# Log: held-error-reset-resume

## Proof (2026-12-16)

- Base: d296efbb (release/0.10.1). Test `shows the #catch again on reset when a memo that the server held still fails` in `packages/brumate/test/resume.test.ts`, fixture `test/render/heldReset.brm`.
- Command: `pnpm --filter brumate test resume.test.ts -t "server held still fails"`.
- Result on base: fails at `expect(document.querySelector('.caught')).not.toBeNull()` after `reset`. Production mode; the first render shows the `#catch`.

## Diagnosis

- The server render of a memo that the markup reads waits for it with `try { m0 = ... } catch {}` (`awaitHeld`, `codegen/markup.ts`). A failed memo leaves `m0` undefined.
- `emitSlots` sends the slot as `m0` for a memo that is not a promise, so the state holds `undefined`. `stateValue` and `heldError` are never called for it, since only `isPromise` slots use them.
- In the browser, `reset` renders the `#try` body, which reads the slot (`$$b.get($$p, 1)`), gets `undefined`, and renders an empty `<p>`. A memo that the render does not wait for goes through `stateValue`, which is why a held error showed in other tests.

## Fix

- `awaitHeld` records the memo. `emitSlots` sends `$$b.stateValue(<promise>)` for it: the value of a memo that is ready, a `MemoError` for a memo that failed.
