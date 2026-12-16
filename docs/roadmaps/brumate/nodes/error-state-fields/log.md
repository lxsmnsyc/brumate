# Log: error-state-fields

- Base a280e879 (release/0.10.1). Existing work: none. `serial.ts` had no Error plugin, so seroval wrote own fields and `cause`.
- Proof on base: `pnpm vitest run test/resume.test.ts -t "an error value in the page state"` in `packages/brumate` fails 2 of 2 (cause true, own fields `cause` and `extra`, `SECRET-token` in the state code). `pnpm vitest run test/error-answer.test.ts` fails 2 of 2 with the plugin removed from the list.
- Paths checked: page state (`crossSerialize`, server.ts), `#loading` fail record (`failScript`, same `syncPlugins`), answers and calls (`stream.ts`, `rpc.ts`, `idempotent.ts`, `cache.ts`), all use the lists of `serial.ts`, so one plugin covers them. A thrown error of a server function answers with the safe text message already (`errorAnswer`).
- Fix: `ErrorPlugin` in `serial.ts`, last in `valuePlugins` (DOMException is an Error in Node, so it must come after its plugin). The page writes `new RangeError("m")`, so the browser core grows by nothing; only the JSON reader of calls gets the plugin.
- Development: `heldError` calls `sendWholeError`, which exempts the error and its cause chain from the plugin, for the dev dock.
- Full suite: load flakes in module-signals, vite, skill and postcss files under parallel workers; all pass when run alone.
