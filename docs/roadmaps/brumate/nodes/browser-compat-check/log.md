# Log: browser-compat-check

- Approach: a script (`scripts/check-browsers.ts`) with `oxc-parser`, `@mdn/browser-compat-data` (BCD), `browserslist` and `postcss`. No ESLint: `eslint-plugin-compat` needs ESLint, and `es-x` works by ES version, not by browser. The script needs 4 dev dependencies at the root, all pinned from `npm view`. Run by Node 26 type stripping (Node 22.18 or later).
- BCD partial implementations count as support. Safari 15.6 has class fields marked partial (parentheses bug), and counting them gave 40 false class-field hits.
- Member names on an unknown receiver (`x.name`) first matched every BCD interface. That gave 237 hits (`.handle`, `.first`, `.direction`, `.ready`). Now only a small CORE_TYPES set is indexed, and a use is reported only when every core type with that name lacks it. Cost: `transition.ready` and `iterator.take()` are missed.
- Receivers of imported modules (`v.union`) are skipped.
- Reachability: `runtime/` files are found from BROWSER_ROOTS by `import` and `import()`, with type-only imports ignored. `cache.ts` and `cookies.ts` are server files and are not roots. Check with `node scripts/check-browsers.ts --files`.
- `new RegExp(` with a string or template is parsed as a regex (the lookbehind of `token-field.ts` is in a template).
- A read of `window.X` or `globalThis.X` that nothing calls is guarded (missing property is `undefined`). Needed for `globalThis.trustedTypes` in built output.
- Built output: the website build holds the REPL, the compiler and the docs demos, so it is noisy. The `todos` and `view-transitions` example builds are small and show the runtime and compiler output. `--dist` scans only .js. Seroval's `Temporal` and `Error.stackTraceLimit` are listed apart.
- Symbol.dispose in `client/updates.ts:1141` is `value[Symbol.dispose]`: with no `Symbol.dispose` the key is `undefined` and the lookup returns `undefined`. Harmless, but reported by the rule.
- `view-transitions.ts:159-160` calls `document.startViewTransition` without a local test. `events.ts:155` and `navigate.ts:63` test it before. The guard is in the callers, so the script reports it.
- Deviation: `test:scripts` script added to the root `package.json` (vitest at the root is needed to run `scripts/browsers.test.ts`). Dev dependencies added at the root: `@mdn/browser-compat-data`, `@types/node`, `browserslist`, `oxc-parser`, `postcss`, `vitest`.
