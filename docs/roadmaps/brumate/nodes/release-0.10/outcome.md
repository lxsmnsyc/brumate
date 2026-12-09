# Outcome: release-0.10

## Release

Released 2026-12-09. The maintainer merged the promotion #547 (116ba3c4, 2026-12-06), then seroval 1.9.0 (#550) and the removal of the 0.3.0 benchmark (#551) went to `main`, and the maintainer merged Version Packages #548 (0c51f5b3). Test and Release passed on 0c51f5b3; the publish job needed the maintainer's environment approval. brumate 0.10.0, @brumate/ui 0.3.2, @brumate/language-core 0.3.4, @brumate/language-server 0.2.2, @brumate/tsc 0.2.2 and @brumate/typescript-plugin 0.1.22 are on npm. `release/0.11` is cut from `main` at 0c51f5b3 and `release/0.10` is closed.

## Checks

From #547, run locally on 78f020fd: build, lint, format:check and typecheck pass. `pnpm test` passes except load timeouts (3 brumate tests and up to 5 @brumate/ui tests) that also fail on the `release/0.10` tip and pass alone; CI passed. All e2e suites pass. check:samples (72 samples) and the website build pass. Todos JS before `load`: 35.6 kB / 14.7 kB gzip (0.9.0: 14.6 kB).

## Deviations

- seroval 1.9.0 (#550) merged into `main` after the promotion, not into `release/0.10`; Version Packages released it.
- loading-await-clone was built and has an outcome, but its status stayed `active`; it is set to `done` here.

## Open

None.
