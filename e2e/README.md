# Smoke tests

These tests build the website and the examples, serve each build, and use it in Chrome. They catch what the unit tests miss because those run in happy-dom, such as a live sample of the docs that renders but does not resume.

```bash
pnpm e2e
```

## Options

- `--only website,todos,tracker,nitro,kit,ui,browser-async,scripts,transitions,printed,fragment` runs only these suites.
- `--no-build` uses the builds that are there. By default it runs `pnpm build`, then the build of each suite.
- `--headed` shows the browser.
- `--install-browser` downloads Playwright's Chromium when no Chrome is found.
- `--chrome 111` or `--chrome 113` runs the suites in an old Chrome. See [Old browsers](#old-browsers).

## Requirements

- Node 22 or later, and `pnpm install` at the root.
- Chrome or Chromium. The tests look for it where the benchmarks look, in [`benchmarks/harness/chrome.mjs`](../benchmarks/harness/chrome.mjs). Set `CHROME_PATH` to use another one.

## Old browsers

Brumate supports the browsers of Vite's default `build.target`, which starts at Chrome 111. Two old builds are listed:

```bash
pnpm e2e --chrome 111   # the floor: a snapshot
pnpm e2e --chrome 113   # a release
```

- `111` is a Chromium snapshot of the main branch (111.0.5563.0 on Apple silicon). Use it to check the floor. It shows uses of web APIs and engine behavior newer than 111, such as `Headers.getSetCookie` or how a custom property reads back. It lacks the fixes of the release branch, so a failure can be one that no released 111 has. No released 111 has an official download.
- `113` is Chrome for Testing 113.0.5672.63, the first stable 113. No 111 or 112 release has an official download. A failure there is one that users had. A pass says nothing about 111 and 112.

`--chrome` overrides `CHROME_PATH`, and the run prints the version. The first run downloads the build with `npx @puppeteer/browsers`, so it needs the network and Node 22.12 or later. It goes to `~/.cache/brumate-browsers`, outside the repo (about 250 MB for each build). Delete that folder to get the space back. `pnpm install` downloads nothing.

The builds of each platform are in `OLD_CHROMES` of [`benchmarks/harness/chrome.mjs`](../benchmarks/harness/chrome.mjs): macOS (Apple silicon and Intel) and Linux x64. Only the Apple silicon builds have run here. The Linux and Intel builds have never run. Linux needs `unzip`. On other platforms, set `CHROME_PATH`. When the floor moves, change that list.

A failure in an old build is a finding about brumate or the app. A suite differs only where the browser does:

- Chrome on macOS does not handle the `ContextMenu` key before 147. A person on macOS gets no menu from the key in such a Chrome either. There the test dispatches `contextmenu` itself. Elsewhere the key alone has to work.
- Up to 113, the animations of a view transition do not name their `old` and `new` pseudo-elements, so the test counts them.
- Before 111.0.5563.22, Chrome skips a view transition when a named element has no `contain: paint` or `contain: layout`. No released Chrome does. The test leaves out the animation checks and that console error.

A failed step skips the rest of its flow, so one failure in `ui` or `website` hides the steps after it.

Firefox and Safari have no run here. Playwright drives Firefox only through its own patched build of a current version, and these suites use Playwright. Playwright's WebKit is current only. `pnpm check:browsers` is the check for both.

## What it checks

Each check is a named step. Any uncaught error, console error or failed request on the page fails the step. A 404 of the favicon is the only error left out.

`website` serves `website/dist/client` with `website/scripts/preview.ts`.

- Each docs page with a live sample loads, and shows as many samples as its markdown has.
- Each sample runs when it is scrolled into view, and shows a result without an error.
- Each button in the result of a sample clicks without an error.
- The counter sample of the state page counts, and its memo follows.
- The validation sample of the forms page shows both field errors for bad input, and the success message for good input.
- The shop demo of the home page adds to the cart.
- A link from the home page to the docs and a link in the sidebar navigate without loading a new page. The back button goes back the same way.

`todos` serves the production build of `examples/todos` with a content security policy of `script-src 'nonce-…' 'strict-dynamic'; require-trusted-types-for 'script'; trusted-types brumate`, and a new nonce for each page.

- The quote streams in after the page.
- Toggling a todo updates the count.
- A todo whose title holds `</script>`, `<!--` and U+2028 is added.
- The state of the layout stays across a route change.
- The counter counts after a navigation, and the todos work after going back.
- Signing the guestbook calls a server function and refreshes the list. An empty name shows the error.
- A link clicked before the core loads navigates, and the page works after it.

`tracker` serves the Nitro build of `examples/tracker` with `serveNitro`: `node .output/server/index.mjs` behind a proxy that adds `require-trusted-types-for 'script'; trusted-types brumate` to each page. The entry of the app sends the nonce policy: it makes a nonce for each response, passes it to `handle`, which writes it on the default script tags, and sends `script-src 'nonce-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'`. A page of the build is a file with no nonce, so it gets Trusted Types only. `serveNitro` fails the run when no page came with a nonce policy. The build prerenders `/about`, `/from`, `/team` and the pages of `/titles`. `/from` and `/titles` are files in `.output/public`. `/about` and `/team` have a `#defer` block, so they are written to the server assets, and the routes send them as the `shell`.

- The list renders, and the activity feed streams in.
- The search and the status filter the list.
- A star shows before the server answers, while the call is held back, and stays after it.
- A link after the star sends no server function calls.
- `/issues/new` sends a visitor who is not signed in to the sign-in page, through the middleware.
- Signing in with a short name shows an error. Signing in goes back to `/issues/new` without a full page load.
- A short title shows its error, then a valid issue opens on its page without a full page load.
- Closing an issue shows before the server answers.
- Delete opens a dialog that takes the focus. Esc closes it, and confirming deletes the issue.
- A related issue that is gone shows the `#catch` of its `#try`.
- Links and the back button load pages without a full page load, and `/about` opens from a link and directly.
- The `#defer` line of `/about` renders on the server for the user who signed in, after a link and directly.
- `/from` and the pages of `/titles` are served as files, with an etag and a length. `/about` and `/team` are sent as shells.
- No page is wider than 320 px on a phone.
- Without scripts, signing in works, and a short title shows its error with the title kept.

`nitro` serves the Node build of `examples/nitro` with `node .output/server/index.mjs`.

- The page resumes, and its counter counts.
- The form calls a server function and the list of notes refreshes, without loading a new page. An empty note shows the error.
- The loader posts the entries of a form and its button when `FormData` takes no submitter, such as in Chrome 111.
- The server gets the name and value of the clicked button, from a form of an `$action` and from a form that the loader posts.

`kit` serves the Nitro build of `examples/kit-app` with `serveNitro`, under the nonce policy of its entry and Trusted Types. Its page renders the components of `examples/ui-kit`, a package of components.

- The components of the package render, with their scoped styles.
- A handler of a package component resumes, and a memo of its module follows.
- A prop that the app changes updates the package component.
- A server function of the package answers.
- The app calls a module of reactive logic of the package.

`ui` serves the Nitro build of `examples/ui`, a page of every part of `@brumate/ui`, with `serveNitro`, under the nonce policy of its entry and Trusted Types.

- `VisuallyHidden`: the link that skips to the content takes no space until Tab reaches it, then shows, and a button with a hidden name has that name for screen readers.
- axe-core finds no violations on the page.

`browser-async` serves the Nitro build of `examples/browser-async` with `serveNitro`, under the nonce policy of its entry and Trusted Types. Each block opens in the browser, and the test settles its promises from the page, so no step waits on a timer.

- `#if` branch and `#for` rows: a `#loading` fallback, an awaited memo and a promise in text, rows settling out of order.
- Root boundary: a block outside every `#loading` keeps the old content until its memo settles.
- `#loading (memo)`: the fallback shows again, and the same nodes and input value come back.
- `#try`: a rejected wait shows the `#catch`.

`printed` compiles small components with the built package, renders them in Node, and serves the pages. It checks the raw HTML that the page state leaves out and reads back from the page, in Chrome's parser.

- Raw HTML in a `<div>` leaves the state, and the page reads it back with no marker left.
- Raw HTML with `<html>` and `<body>` tags, in a `<button>`, in an `<li>`, or with a `<script>` stays in the state. The same HTML between markers shows that Chrome moves or changes it.
- Raw HTML that copies the marker of a value, before or after it, leaves that value in the state, and the page reads no copy.
- A `#try` whose `#loading` fails: in order, the `#catch` body replaces the whole body. Streamed, the page reads the value before the swap.

`fragment` writes a small app whose root layout renders no `<html>` into `e2e/.output/fragment`, and serves its production build.

- A client navigation to a page with `#loading` blocks keeps the layout, shows the fallbacks, then the bodies.
- Going back before the bodies arrive drops them.

## Failures

The summary lists each failed step with its error. The run exits with 1 when a step fails.

A step fails after 10 minutes, so a page in an endless loop does not hang the run. The later steps on that page are skipped.

A failed step saves a screenshot and the HTML of its page in `e2e/.output/<time>/`. Git ignores that folder.

When a step fails, the later steps of the same flow are skipped, because each needs the one before.

## Adding a check

- To check more on a page, add a step to the suite in `suites/`. A step is `runner.step(suite, name, { page, errors }, check)`, or a step of a flow from `runner.flow(suite, { page, errors })`. `errors` comes from `watch(page)` in `lib.mjs`. Throw, or call `assert`, to fail the step.
- To check another app, add a file in `suites/` that exports `build`, `start` and `run`, and add it to `SUITES` in `run.mjs`.
  - `build` lists the commands that build it, as `[command, args, options]`.
  - `start()` serves the build and returns `{ url, stop }`. `startProcess` in `lib.mjs` runs a server and waits until it answers.
  - `run({ browser, url, runner })` runs the steps.

`scripts` serves the production build of `examples/external-scripts` under the same policy, and answers the files of `https://third-party.test` itself.

- A script of `#head` without a trigger is a `<script>` with the nonce, and the others are `<template b-script>`.
- `idle` asks for its file after `DOMContentLoaded`. `interaction` waits for a key. `visible` waits until the element after it is in view.
- An inline script runs once, under the nonce and Trusted Types, with its code as written, also in a block that the browser opens.
- Two blocks with the same `src` request it once.
- A client navigation keeps the scripts, requests only the new files, and runs a `data-rerun` script again.

`transitions` serves the production build of `examples/view-transitions` under the same policy and reads the animations of the pseudo-elements that the browser makes.

- No element has a `view-transition-name` at rest, and none after a transition, also with `prefers-reduced-motion`.
- A list that `transition()` reverses has a group for each item, one that is added has only a new image, one that is removed has only an old one, and an element out of view is not named.
- A handler without `transition()` starts none, and with `prefers-reduced-motion` a handler starts none.
- A client navigation pairs the two elements of one `viewTransitionName`.
- In a browser without `startViewTransition`, the handler and the navigation run as before.
