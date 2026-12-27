# Log

- 2026-12-27: base 7044532c. Removed the `.fails` of the pin in `promise-prop.test.ts`, then `pnpm --filter brumate test promise-prop`: 1 failed (`[]`, expected `['Ada']`).
- Callers of `stop()`: `start` returns it as public API (website/docs/reference-server.md), the dev entry of the Vite plugin passes it on, and `brumate/testing` calls it on unmount and on `close`. So it can be reached. Fixed in `boot.ts`.
- todos on base: boot JS 15462 B gzip. Branch: 15494 B.
- 2026-12-27: review of 890423e3 found that a replaced loader could run `handle` before any `init`. Now each loader calls `init` unless a newer one did. `ready || order === loaders` guards `dispose`. A guard on `init` is needed too: without it an older core that loads late replaces the newer options.
- Rebased on fd6ff19a. todos boot JS: 15454 B to 15509 B gzip.
- 2026-12-27: second review was clean. `stop` now returns early on a second call. Added the observer test; it fails without `stopObserving()` in `init`. todos boot JS: 15505 B gzip.
