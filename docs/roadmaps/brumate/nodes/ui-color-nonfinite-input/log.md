# Log

2026-12-16, base 6bd6452b (release/0.10.1): added `describe('non-finite numbers')` to `packages/ui/test/color.test.ts`. Command: `pnpm --filter @brumate/ui test color.test.ts`. Result before the fix: 2 failed, 29 passed (the NaN hue input is accepted, the tiny chroma gives a non-finite saturation).
