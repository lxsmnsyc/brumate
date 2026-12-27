# Log: simplify-ui-rest

- Base: `origin/feat/simplify` at 4d572cd0. `@brumate/ui` suite: 88 files, 939 passed, 1 expected fail.
- `disabled.brm.ts`, optional `interact` callbacks and the Switch memo: suite unchanged.
- `presence.brm.ts`: a destructured value of a module function is `const` (BRM165), so the helper gives functions for the writes of `show` and `hide`.
- Removing `rested = false` from the new helper passed every test. New test in `modal.test.ts`; it passes with the base `ModalOverlay.brm`.
