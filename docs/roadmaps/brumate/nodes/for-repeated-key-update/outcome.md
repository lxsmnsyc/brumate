# Outcome: for-repeated-key-update

## Built

- `list` in `packages/brumate/src/runtime/client/lists.ts` chains old items with the same key (`Item.next`). Each new occurrence of a key takes the next old item of the chain in order. Old items left over go through `leave`, so they close and run their cleanups. No warning or error.
- One sentence in `website/docs/control-flow.md` next to the `by` key line.
- Fixture `test/render/repeatKeys.brm` and tests in `test/resume.test.ts` ("a #for with repeated keys"): the briefed cases `[0,0]` to `[0,0]`, `[1,1]` to `[1,1,1]`, `[1,1,1]` to `[1,1]`, `[0,0]` to `[0]`, a mixed case, same-node reuse, and a browser-rendered first list.
- Patch changeset `.changeset/for-repeated-key-update.md`.

## Proof

- base: e580e5b8, `pnpm vitest run test/resume.test.ts -t "repeated keys"` in `packages/brumate`: 5 failed, 1 passed.
- branch: same command: 7 passed (same tests plus the same-node test).

## Deviations

- The property harness and the `it.fails` pin are not ported (they are on `feat/invariants`). The orchestrator flips the pin after the merge.

## Stubs left

- None.

## Gotchas

- A render fixture without defaults for its props breaks the differential test, so `repeatKeys.brm` defaults `start`.
- `differential-4` `refLoop` failed once in a full run under load and passed alone.
- Windowed lists with repeated keys: parked items are still keyed once per key. Not changed.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: all pass (one differential flake rerun alone, passes).
- `npx oxlint`, `npx oxfmt --check` on changed files, `pnpm typecheck`: pass.

## Size

- todos, JS before load: 14.7 kB gz base, 14.8 kB gz branch (+0.1 kB, within the 0.3 kB budget). Client JS in dist 33.3 to 33.4 kB gz.
- Estimated S, actual S. Risk estimated medium, measured low: common path adds one chain check per item.
