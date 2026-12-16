# Log: offscreen-hidden-text

## Proof on the base

- base: `a4f12cdc` (release/0.10.1 tip).
- command: `pnpm vitest run test/resume.test.ts -t "top-level text of a hidden body"` in `packages/brumate`.
- result: fails. After toggle (render), toggle (hide), bump: `expected 'Body1' to be 'Body'`. The count text node of `Total {count}` showed `1` while the body was hidden. After the show it showed `Total 0`, a stale value, in an earlier version of the test.
- cause: `text` in `runtime/client/inserts.ts` wrote `data` of a kept text node (a clone) without the check that `write` has for hidden text (`hiding.nodes`).
- fix commit: the same test passes with the check.
