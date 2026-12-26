# Outcome: browser-fix-runtime

## Built

- `runtime/client/updates.ts` `toCleanup`: reads `value[Symbol.dispose]` only when `Symbol.dispose` exists.
- `runtime/view-transitions.ts` `begin`: calls `document.startViewTransition?.(...)`. Its callers test `typeof` first.
- `runtime/devtools-panel/`: `[...list].sort()` and `[...list].reverse()` replace `toSorted` and `toReversed` (6 uses). `copy.ts` `startWrite` uses `ClipboardItem` inside the `if` that tests it.
- `examples/view-transitions/src/routes/index.brm`: `[...items].reverse()`.
- `.changeset/devtools-firefox-114.md` (patch): the devtools panel works in Firefox 114.

## Proof

- base: 50a2624a, `pnpm check:browsers --dist examples/todos/dist/client --dist examples/view-transitions/dist/client`: 5 shipped, 6 built and 7 dev violations.
- branch: the same command: 2 shipped (both `@brumate/ui`), 0 built, 0 dev.

Left for browser-fix-ui, so the command still exits 1:

- `packages/ui/src/CalendarGrid.brm:52:10`, `ariaLabel`.
- `packages/ui/src/ColorWheelTrack.brm:81:5`, CSS `forced-color-adjust`.

No brumate or example site is left. The 20 seroval sites that the script lists as guarded by a dependency flag are unchanged.

## Deviations

- The changeset: the brief says a dev-only rewrite with no behavior change needs none. `toSorted` and `toReversed` threw in Firefox 114, so the panel behaves differently there.

## Stubs left

- None.

## Gotchas

- None.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`, run as 4 non-overlapping parts: 131 files passed, 4002 tests passed, 1 expected fail. No snapshot changed.
- `pnpm test:scripts`: 25 passed.
- `pnpm e2e --no-build --only transitions`: 7 passed.
- `pnpm lint` (0 errors), `pnpm format:check`, `pnpm typecheck`, `pnpm build`: pass.
- Todos gzip (`pnpm bench --only brumate --scenario todos`): JS 15206 B on 50a2624a, 15197 B on the branch (14.8 kB both). The todos bundle of the bench holds none of the changed code, so the difference is noise. An app with effects pays for the `Symbol.dispose` guard: 24 B raw and 31 B gzip in the client chunk of `examples/todos`. `docs/performance.md` records 13.9 kB, which the base already exceeds.
- Not run: the tests of `@brumate/ui` and the other packages, since none of their files or imports changed in behavior; the other e2e suites.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
