# Log: ui-reopen-max-height

- base 9bd90dac. `pnpm --filter @brumate/ui test popover position` with the new tests and the base `position.ts`: 1 failed, 46 passed. `sets max-height to the new room when it opens again while it leaves`: `280px` for `480px`.
- Cause: a second follower on the same element reads its own inline `max-height` as the author's.
- Fix: `position.ts` keeps the `max-height` it set in a `WeakMap` by element, and takes it off before a new follower reads the author's CSS.
- Review of 9898ee92: keeping the author's `capped` by element was a regression when the author takes their value off during the leave.
- Two followers on one element write over each other's `top` without end. A test that starts a second follower has to stop the first one. `hold` does that in the parts.
