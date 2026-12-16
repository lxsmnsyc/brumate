# Log: await-callbacks-after-swap

## Proof on the base (827aa79c, release/0.10.1 with loading-reopen)

Command: `npx vitest run test/resume.test.ts -t "callbacks of a body that waits|no \$client callback for a body"` in `packages/brumate`.

Result before the fix: both new tests fail with `expected [ 'callback ada1' ] to deeply equal []`. The callback of the first kid ran while the body was held, and also when the block closed before the memos settled.

Cause: `fillRange` in `waits.ts` called `insertHTML(end, out)` for the rest of a wait whose body is held. `insertHTML` scans the markup (`options.listen`) and the loader starts a `load` `$client` callback at once, in a fragment that is not in the page.

Result after the fix: both pass.
