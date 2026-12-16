# Log: in-order-catch

## Proof on the base

- Base: 3297a22a (`origin/release/0.10.1`).
- Test: `shows the #catch of a #try inside a #loading body, as the stream does` in `packages/brumate/test/order.test.ts`, fixture `test/render/inOrderCatch.brm`.
- Command: `pnpm vitest run test/order.test.ts` in `packages/brumate`.
- Result before the fix: 1 failed. The page was `<p class="head">head first</p><!--b0.0:0--><!--l0.0.0--><i>wait</i><!--/l--><!--/b-->`, with no `<u>caught</u>`.
- Result after the fix: 8 passed.

## Cause

`catches` were put into the page shell (`rendered`) before `inlineBodies`. The `<!--b...-->` block of a `#try` that sits in a `#loading` body is not in the shell, so `replaceBlock` found nothing. The catches now go in after the bodies are inlined.
