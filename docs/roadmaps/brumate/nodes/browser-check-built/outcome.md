# Outcome: browser-check-built

## Built

- `pnpm check:browsers --dist` lists `role` and the `aria*` attribute properties on a receiver that may be a plain object as `unsure` (`unsure` in `--json`). Unsure sites do not set the exit code.
- `ariaNotify` and the element references (`aria*Element`, `aria*Elements`) are never unsure. The script reads the ARIAMixin link of BCD, so a new `aria*` method outside ARIAMixin stays a violation.
- They stay violations when the receiver is `document.body`, an element member (`documentElement`, `activeElement`, `parentElement`, `firstElementChild`, `lastElementChild`, `nextElementSibling`, `previousElementSibling`), a call of `querySelector`, `closest`, `getElementById`, `createElement`, `createElementNS` or `elementFromPoint`, or a variable in scope whose declaration has one of these as its value, also a `var` of a nested block and a `switch` case.
- Source files have no unsure sites, and a template with `${}` is never a guard, so the shipped scan of `packages/` is as strict as before.
- A string key (`x["name"]`, or a template with no `${}`) is read like a name, also in guards.
- The script header states what the unsure list hides and that `--dist` scans .js and .mjs.
- No changeset: a repo script, nothing a user can see.

## Proof

Scratch app that imports all 122 `.brm` files of `@brumate/ui`, production build, `--dist`.

- base 375475b2: 20 built violations, all `[api] role`, exit 1.
- branch: 0 built violations, 20 unsure, exit 0.

`website/dist/client`: base 37 built violations (22 `role`); branch 15 built violations and 22 unsure. The 15 are the same sites as the base. `examples/todos` and `examples/view-transitions` (`vite build --app`): 0 built violations and 0 unsure on base and branch.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- What unsure hides from the exit code: a real `role` or `aria*` use in a build on any other element, such as `event.target`, `currentTarget`, `firstChild`, `children[0]`, a `querySelectorAll` result, a parameter, a destructured or loop variable, or a variable assigned after its declaration. The site is still printed.
- `--dist website/dist/client` exits 1 with 15 sites that this node does not touch: `toSorted` (`website/ui/demos/FormFilterBarDemo.brm`), `startViewTransition` (`website/src/theme-switch.ts:39`, guarded by an early return, which the script does not read), `ClipboardItem` (`website/src/components/CopyMarkdown.brm:12`), and 12 in the playground worker chunks (`Float16Array`, `withResolvers`, `getSetCookie`, `toReversed`, `pseudo`). The worker bundles the brumate server runtime (`server.ts`, `cookies.ts`) and postcss, which the source scan leaves out as server-only. `pseudo` is a postcss method, not an `Element` property. The story acceptance names built output, so the orchestrator decides whether the website build counts.
- A string key brought up no new site in the source scan or in the four builds.

## Proposed learnings

- None.

## Verification

- `pnpm test:scripts`: 42 passed. Ten mutations of the ARIA filter, the built/source wiring, the unsure list, the exit code, `body` and the element calls each fail a test.
- `pnpm check:browsers`: exit 0, 0 shipped violations.
- `pnpm lint` (0 errors), `pnpm format:check`, `pnpm typecheck`: pass. `tsc --noEmit --strict` on the two script files: pass.
- Package test suites: not run. No file under `packages/` changed.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low. Only the check script and its test change.
