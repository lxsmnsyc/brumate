# Outcome: restart-before-core

## Built

- `start(); stop(); start()` before the core has loaded now keeps reading the records that stream in (`packages/brumate/src/runtime/boot.ts`).
- Each loader takes a number. A loader calls `init` unless a newer one has called it, so its queued events never reach a core without options, and an older core that loads late does not replace the newer options.
- `stop` calls `dispose` when the core of its loader has loaded, or when no loader started after it. A second call of the same `stop` does nothing, so it cannot stop the core of a newer loader.
- `init` in `runtime/client/resume.ts` disconnects the marker observer of the `init` before it.
- The comment of `dispose` states what a stop leaves undone.
- Changeset `.changeset/restart-before-core.md` (patch).

## Reach

- `stop()` and `start()` in one turn is reachable. `start` from `brumate/loader` returns `stop` as public API, so a host that mounts, unmounts and mounts again reaches it.
- `brumate/testing` also calls `stop` on the last unmount, and `mount` starts a new loader on the same document. It reaches the case when the second render ends before the core loads. No test reproduces this path.
- No caller in the website or the examples calls `stop`. Both call `start` once.

## Proof

- base: 7044532c, the pin without `.fails`, `pnpm --filter brumate test promise-prop`: 1 failed, reads `[]`, expected `['Ada']`.
- branch: the same command passes.
- `test/property/scope-lifetimes-gaps/restart.test.ts`: two and three loaders, each with a click while it listens, and `serial` promises settled in both orders. It asserts the count, that the newest loader gets the errors, that nothing is rejected, and that the last `stop` stops the core. One case stops a core that already runs, one calls an old `stop` again, and one checks that no marker observer is left after two `init` calls.
- The first commit (skip `init` in a replaced loader) failed 6 of these: its queued `handle` could run before any `init`, which loses a click. The base fails 3. Calling `init` without the number check fails 4.

## Deviations

- The `open` helper in `test/property/block-machines/harness.ts` has a `begin` option in place of `restart`.

## Stubs left

- None.

## Gotchas

- `boot.ts` keeps two module variables, `loaders` and `inited`, because all loaders share one core.
- When a newer loader's `serial` fails to load, an older replaced loader that called `init` leaves the core reading records. No test covers it.
- Two loaders that run at once on one page are still not supported: `init` of one replaces the options of the other.

## Proposed learnings

- None.

## Other findings

- None.

## Verification

- `packages/brumate`: `vitest run --maxWorkers=2`, 226 files, 4456 passed, 5 expected fail.
- `pnpm typecheck`, `pnpm lint` (warnings only), `pnpm format:check`: pass.
- `pnpm bench --only brumate --scenario todos` against fd6ff19a: JS at boot 15454 B to 15505 B gzip (+51 B), all client JS in dist 36114 B to 36165 B gzip (+51 B).

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium. The order in which two loaders load their core decides the path, and the first version lost a click. The second review found the change clean and asked for the guard on a second `stop` and the observer test.
