# Log

- Base: 6bd6452b (release/0.10.1).
- Proof: `pnpm --filter @brumate/ui test token-field.test.ts` with the new test "finds the same tokens when the text is split over adjacent text segments" fails on the base (`[text "@", text " "]` finds no token, `[text "@ "]` finds one).
- After the fix the same command passes.
