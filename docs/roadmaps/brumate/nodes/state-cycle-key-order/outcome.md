# Outcome: state-cycle-key-order

## What was built

- `packages/brumate/package.json` needs `seroval` `^1.9.4` and `seroval-plugins` `^1.9.1`. seroval 1.9.0 wrote an entry that refers to a container still being written as an assignment after the container, so a Map, Set or plain object in a cycle read back with that entry last. seroval 1.9.4 writes it in place.
- `test/resume.test.ts`: "reads a Map, a Set or an object that holds itself in the order it had". It fails with seroval 1.9.0 (keys `[null, '</s>', 'b', map]`) and passes with 1.9.4.

## Deviations

- The worker first fixed this inside brumate by rewriting the first state record (commit fcc5f048). The maintainer asked to check later seroval versions first; 1.9.4 fixes Map, Set and plain-object order, so the rewrite was dropped and only the test kept.

## Gotchas

- The `it.fails` pin on `feat/invariants` turns into a plain `it` when `main` is merged into it after the release.
