# Questions for the maintainer

## How should Safari 16.4 (the floor of Safari and iOS) be covered?

Updated 2026-12-15: the floor is now Vite's default target, so the version is 16.4, not 15.6. The options are unchanged. BrowserStack and Sauce Labs have free plans for open source projects, which lowers the cost of option 3.

Safari 16.4 cannot run on this machine, and Playwright's WebKit is current only. The lint (browser-compat-check) finds uses of APIs and syntax newer than the floor, but it cannot show that the page works in the old engine. Chrome 111 and Firefox 114 run locally (browser-old-engines).

Options:

1. Lint only for Safari. Cost: no new files or money. Risk: a layout or event bug that exists only in old WebKit goes unseen.
2. A manual check on BrowserStack Live (or a device) before each minor release, recorded in the release node. Cost: about 30 minutes per release, and a BrowserStack account (free for open source projects on request, otherwise paid). No code.
3. Automated runs on BrowserStack Automate or Sauce in e2e. Cost: a paid plan, an access key as a secret, a new network dependency for `pnpm e2e`, plus about one node of effort (M). e2e does not run in CI today, so the key would live on the maintainer's machine.

Recommendation: option 2. The shipped code of Safari 16.4 is the same code the lint checks, and the likely failures (missing APIs, syntax) are what the lint finds. Option 3 costs a paid service for a check that runs a few times a year.

**Answer (the maintainer, 2026-12-15): option 1.** Safari is not tested in a browser. `pnpm check:browsers` is the only Safari check.
