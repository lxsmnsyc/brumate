# Log

- Base 26e53547 (release/0.10.1). Test `a syntax error in a script` in `packages/brumate/test/diagnostics.test.ts`.
- Command: `npx vitest run test/diagnostics.test.ts -t "syntax error in a script"` in `packages/brumate`.
- Before the fix: fails. `<script>let a = </script>` throws `Unexpected token (Test.brm:1:17)` with no code.
- After the fix: passes. The message is `Syntax error in the script code: Unexpected token [BRM218] (Test.brm:1:17)`.
