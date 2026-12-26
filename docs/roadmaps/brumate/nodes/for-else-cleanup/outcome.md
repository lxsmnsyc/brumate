# Outcome: for-else-cleanup

## Built

- `runtime/client/lists.ts`: with no row in the page, rows replace the `#else` of `#for` or `#repeat` through `removeBlock`, as a branch of `#if` closes. Components of the fallback are destroyed and run their cleanups before the rows render.
- `runtime/client/lists.ts`: the walk for rows skips a block in the range. A list in the `#else` gave its items to the outer list, which kept them as its rows.
- `runtime/client/updates.ts` (`effect`) and `async-effect.ts` (`asyncEffect`): no run for a scope that is `gone`. The `$client` callback of the fallback of a `#client ('load')` block ran after the body replaced it, and its cleanup never ran.
- `test/property/scope-lifetimes/fallbacks.test.ts`, `.changeset/for-else-cleanup.md`.

## Proof

- base: 1e32fcea, `pnpm --filter brumate test property/scope-lifetimes/fallbacks.test.ts`: 29 of 36 fail.
- branch: 35 pass, 1 expected fail.
- With the `lists.ts` change only, the 4 `#client` tests fail. Without the block skip, the 4 tests of a list in the `#else` fail.

## Other blocks

| Block                                               | Result                                                         |
| --------------------------------------------------- | -------------------------------------------------------------- |
| `#client`                                           | cleanups ran, but `$client` ran after the fallback left. Fixed |
| `#loading`, browser fallback, first load and reload | no gap, tested                                                 |
| `#loading`, fallback that the stream replaces       | gap, `it.fails`                                                |
| `#try` with `reset`                                 | no gap, probe only                                             |
| `#defer`                                            | swaps by a script too. Not tested                              |
| `#offscreen`                                        | has no fallback                                                |

## Inventory row

| SCP-21 | A component in a fallback is destroyed, with its cleanups, when the body or the rows replace it, and a scope that left runs no effect or `$client` callback. | `lists.ts` `list`, `updates.ts` `effect`, `async-effect.ts` `asyncEffect` | scopes | example | scope-lifetimes/fallbacks.test.ts (`it.fails` pin: streamed `#loading` fallback) | none |

## Deviations

- Outside the owned paths: `updates.ts` and `async-effect.ts`.

## Stubs left

- None.

## Gotchas

- The script of the stream swaps a `#loading` body over its fallback and nothing tells the client. The scopes of the fallback stay, and their cleanups wait for a block around them to close, or never run.

## Proposed learnings

- A walk over the nodes of a block must skip the blocks inside it | their items look like its own | packages/brumate/src/runtime/client | yes, fallbacks.test.ts

## Verification

- `pnpm --filter brumate test`: 210 files, 4388 pass, 5 expected fail, 2 skipped.
- `pnpm build`, `pnpm lint` (warnings only), `pnpm format:check`, `pnpm typecheck` pass.
- `pnpm e2e --only ui,todos,tracker`: ui 62, todos 10, tracker 21 pass.
- `todos`, JS before `load`, gzip: 15,394 B before, 15,453 B after (+59 B).

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium. Every `$client` callback and effect has a new guard.
