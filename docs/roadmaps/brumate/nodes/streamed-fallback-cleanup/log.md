# Log: streamed-fallback-cleanup

- Proof on f728c0ac: with `server.ts`, `resume.ts` and `navigate.ts` of the base, `pnpm --filter brumate test scope-lifetimes/streamed.test.ts scope-lifetimes/fallbacks.test.ts` fails 25 of 68. That includes the former `it.fails` pin. The proof ran after the code was written.
- A client-only way was rejected: after the swap, the client cannot tell the fallback's scopes apart. A component with no markup leaves no trace, and a closed or hidden block is also out of the page.
- The server names the fallback's scopes. The swap script did not change.
- Review: the `#defer` template moved from the end of the page into the block, and the record of a `#defer` body carries no list. A partial navigation lost the template before, and a type mismatch in `own` hid it.
