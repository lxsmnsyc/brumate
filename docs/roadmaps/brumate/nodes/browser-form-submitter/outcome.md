# Outcome: browser-form-submitter

## Built

- `packages/brumate/src/runtime/read-form.ts`, `readForm(form, submitter)`. It probes for the second argument of `FormData`. A browser that has it reads the form as before. Without it, one hidden field before the button stands for the button, so its entry is at its place in the order of the form.
- `rpc.ts` (`$action` forms) and `loader.ts` (forms that the loader posts) read forms with it.
- `scripts/check-browsers.ts` reports arguments and options that the floor lacks. Option keys and versions come from BCD. The positions of parameters are listed in `PARAMETERS`, since BCD does not give them. A function with a probe (`try { new X(a, b); } catch`) is not reported. See the file header.
- `check:browsers` now reads `loader.ts`, `static-loader.ts`, `env.ts`, `gather.ts`, `values.ts` and `packages/brumate/forms`. A test compares the exports of the package with the files that it reads.
- `examples/nitro/src/routes/choose.brm` and three steps of `e2e/suites/nitro.mjs`.

## Proof

- base: 9dff5007, `pnpm e2e --only nitro --chrome 111` with the route and the steps: `result: no button` and `page: no button` after a click on "delete".
- branch: the same command: 5 passed. Also 5 passed in the current Chrome.

Differences from the native entries, in Chrome and Edge 111 only:

- An image button sends its name and value instead of `name.x` and `name.y`, and nothing without a name. Only a server function that reads the fields of an image button would see it.
- A submit input with a name and no `value` sends an empty string, where Chrome sends its label, such as `Submit`.

Both were left out to keep the first chunk small: the branches for them cost 86 B gzip more.

## What was looked at

All BCD sub-entries of functions that are above the floor, against the calls of the runtime and `@brumate/ui`:

- `addEventListener` options (`capture`, `passive`, `once`, `signal`), `focus({ preventScroll })`, `scrollIntoView({ block })`, `attachShadow({ mode })` (devtools), `fetch` and `Request` init (`method`, `headers`, `body`, `signal`, `duplex`), `createElementNS`, `getContext('2d')`, `URLSearchParams`, `JSON.parse` (no reviver context), `Intl` constructors.
- One finding besides `FormData`: `duplex: 'half'` in `serial.ts`. Firefox and Safari lack it and cannot send a stream body at all, so the check lists it as harmless.
- Three findings in the builds of `examples/ui` and the website: `roundingIncrement: 1`, `roundingMode: 'halfExpand'` and `roundingPriority: 'auto'` of `@internationalized/number`. All are the defaults, so the check does not report these values.
- With every example build and the website build as `--dist`: no report of an argument or option. 15 reports of API names remain (13 after `browser-docs`), all in the website build (the compiler that it runs in the page, and guarded uses). This change does not touch how names are found.

The check does not see an option that is built apart from its call, such as with `Object.assign`, or a positional parameter that `PARAMETERS` does not list.

## Deviations

- `loader.ts` had the same bug and is changed, though the brief does not own it.
- Edited outside the owned paths: the e2e suite, its README, the `nitro` example, tests and the changeset.
- The two leftovers in the brief's Context are not changed. The `?.` in `view-transitions.ts` is what keeps `check:browsers --dist` quiet there, since a minifier drops an ignore comment. In `updates.ts`, a browser without `Symbol.asyncDispose` reads `value[undefined]`, which is `undefined` for a real cleanup object.

## Stubs left

None.

## Gotchas

- happy-dom differs from browsers in `FormData`: it sends a disabled submitter, leaves out an empty button value and reads an image input as a text field. Compare in Chrome.

## Proposed learnings

- Check the arguments of a new API call against BCD, since an older browser ignores them without an error | this bug | `packages/*/src` | yes (`check:browsers`)

## Verification

- `pnpm --filter brumate test`: 132 files, 4015 passed, 1 expected fail.
- `pnpm test:scripts`: 52 passed. `pnpm check:browsers`: 0 violations. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- `pnpm e2e --only nitro` in the current Chrome and with `--chrome 111`: all pass. `todos` and `tracker` passed in both with the first version of the fallback.

## Size

- gzip of `todos` (`examples/todos`, level 9): +117 B in the chunk that loads first, +123 B in all JS.
- Estimated S, actual S.
- Risk estimated medium, measured low: a browser with the argument runs the same call as before, after the probe.
