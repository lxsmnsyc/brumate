# Outcome: error-state-fields

## Built

- `ErrorPlugin` and `sendWholeError` in `packages/brumate/src/runtime/serial.ts`. Every serialization for the browser (page state, `#loading` records, server function answers, calls) now writes an `Error` as its class, name and message. A subclass keeps the built-in class it extends and its own name. An `AggregateError` arrives as an `Error` named `AggregateError`, without `errors`.
- `heldError` in `runtime/server.ts` marks the held memo error of development as whole, for the dev dock. Production uses the safe error.
- `storePlugins` (serial.ts) is `syncPlugins` without `ErrorPlugin`, for cached results, idempotent replays and shared-call keys, which stay on the server and keep errors whole.
- Development keeps three errors whole: the held memo error, the `#catch` error (`caught()`) and the reason of a rejected promise prop. The mark is a registry symbol, so copies of the runtime agree.
- Docs: new "Errors" section and table row in `website/docs/reference-serialization.md`.
- Changeset `.changeset/error-state-fields.md` (patch).

## Proof

- base: a280e879, `pnpm vitest run test/resume.test.ts -t "an error value in the page state"` (packages/brumate): 2 failed. `test/error-answer.test.ts` fails 2 of 2 without the plugin.
- branch: the same commands pass.

## Deviations

- None. A thrown error of a server function was already answered as a safe text message, so only returned errors needed the plugin.

## Stubs left

- None.

## Gotchas

- The plugin must stay after `DOMExceptionPlugin` in `valuePlugins`: `DOMException` is an `Error` in Node.
- An app plugin that matches `Error` still wins, as app plugins come first.
- The held memo error in development is sent whole on purpose. Any other error in development is stripped too.

## Proposed learnings

- A new browser-bound value class needs a seroval plugin, not default seroval handling | seroval writes own fields and causes | packages/brumate/src/runtime | no

## Verification

- `resume.test.ts` alone, with `--testTimeout=60000` because of machine load (load 25): 715 passed. `error-answer.test.ts`, cache and idempotent tests pass.
- Size, `pnpm bench --only brumate --scenario todos`: JS before load 35.7 kB raw / 14.7 kB gz on the branch, 35.6 kB / 14.7 kB on a280e879. Core unchanged within rounding.
- `pnpm --filter brumate test` (first run): all pass except load flakes (module-signals, vite, skill, style-files-postcss) that pass alone.
- `pnpm exec oxlint`: no findings in changed files. `oxfmt --check`: only other nodes' briefs fail (not mine). `pnpm typecheck` and `pnpm --filter website check:samples`: pass.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured low. The page code uses the plain constructor, so the browser core is unchanged.
