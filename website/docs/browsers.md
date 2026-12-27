---
title: Supported browsers
type: reference
---

# Supported browsers

brumate and `@brumate/ui` support the browsers of Vite's default [`build.target`](https://vite.dev/config/build-options#build-target). With Vite 8, the major that brumate needs, these are the oldest versions:

| Browser       | Oldest version | How brumate checks it                                |
| ------------- | -------------- | ---------------------------------------------------- |
| Chrome        | 111            | Lint, and browser tests in 113 and a pre-release 111 |
| Edge          | 111            | Lint only                                            |
| Firefox       | 114            | Lint only                                            |
| Safari        | 16.4           | Lint only                                            |
| Safari on iOS | 16.4           | Lint only                                            |

- The versions come from the config that Vite 8.3.4 resolves.
- They move when brumate moves to a new Vite major.
- IE 11 is not supported. It has no ES modules and no `Proxy`, and brumate needs both.

## Browser tests

The tests use the website and the example apps, on macOS. They run in the current Chrome, in Chrome for Testing 113 and in Chromium 111.0.5563.0.

- Chromium 111.0.5563.0 is a pre-release build. No released Chrome 111 or 112 was tested.
- Chrome for Testing 113 is the oldest Chrome release with an official download.
- The run in the pre-release 111 does not check the animations of view transitions.
- The tests are run by hand, not in CI. [How to run them](https://github.com/lxsmnsyc/brumate/blob/main/e2e/README.md#old-browsers).

## Lint

CI runs `pnpm check:browsers` on the source of the client runtime and of `@brumate/ui`. It looks there for APIs, syntax and CSS features that a browser of the table lacks, with the data of MDN.

- It can miss a use, so a passing run does not show that the code works in a browser.
- A newer feature passes when the code tests for it first, or marks it with a reason.
- It does not check the code that the compiler writes, your app or your dependencies.

## Limits

- Firefox before 144 and Safari before 18 have no view transitions. `transition()` and navigation update the page without an animation.
- View transition classes need Chrome or Edge 125, Firefox 144 or Safari 18.2. Types need Chrome or Edge 125, Firefox 147 or Safari 18.2. In older browsers of the table, CSS rules that select them do nothing.
- In Chrome and Edge 111, a form that posts to a server function sends an image button as its name and value, not as `name.x` and `name.y`. An image button without a name sends nothing. A submit input with a name and no `value` sends an empty string.
- Chrome on macOS before 147 ignores the `ContextMenu` key, so `ContextMenu` of `@brumate/ui` does not open from that key.

## Older browsers

brumate tests nothing below the table. The Vite plugin sets no `build.target`, so your app can set its own:

```ts
// vite.config.ts
import brumate from 'brumate/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [brumate()],
  build: { target: ['chrome100', 'safari15'] },
});
```

A lower target rewrites newer syntax where Vite can. It adds no missing API, so your app has to add polyfills, and you have to test it in those browsers.

## Related

- [Plugin options and modules](./reference-plugin.md): the options of the Vite plugin.
- [Deploying](./deploying.md): building the app for a host.
- [`@brumate/ui`](../ui/introduction.md): the rule for the platform features that a part uses.
