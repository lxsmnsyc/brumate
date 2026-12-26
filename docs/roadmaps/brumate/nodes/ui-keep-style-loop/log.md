# Log: ui-keep-style-loop

- Base b79fe21b, unit tests: both new tests fail with 21 writes against 1 (the bound is 20).
- Base b79fe21b, `pnpm e2e --chrome 111 --only ui` (e2e files of 85cc751b): 12 passed, Popover did not answer in 180 s, 48 skipped.
- Engine probe: Chromium 111 makes a mutation record for each write of a custom property, also an unchanged one. A standard property makes none for an unchanged value. A refused value keeps the old one and makes no record in 111 and 159. Chromium 159 also rewrites `top: 123.45678901px` to `123.457px`, without a record on the second write.
- Fix in `keepStyle`: keep the value read back after each write, and compare reads.
- Branch in 111: 23 passed, the context menu step fails at the key, 37 skipped. With a temporary dispatch of `contextmenu` in the suite: 61 passed.
- Review of 371e35ff: clean. It found the same mistake in `fit()`, on the base in every browser. Proved by a unit test and a browser page, then fixed.
