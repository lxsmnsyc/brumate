# Outcome: invariants-cover-gaps

## Built

Tests in `packages/brumate/test/property/`, and updates of `nodes/invariants-inventory/inventory.md` (covered-by cells, SCP-21, wording of ORD-16 and STR-08).

After the review:

| row    | break                                       | failing test                         |
| ------ | ------------------------------------------- | ------------------------------------ |
| CMP-23 | `++` and `--` change nothing                | compiler-stages/rules.test.ts        |
| BLK-15 | the report of a rejection ignores the scope | block-machines/reject-once.test.ts   |
| ORD-16 | no `viaContext` guard                       | update-order-gaps/own-writes.test.ts |
| STR-03 | a memo that threw computes again            | server-streaming/streaming.test.ts   |
| CMP-14 | `readsPlain` accepts every read             | compiler-stages/rules.test.ts        |
| RES-12 | `b-fail` does not call `failBoundary`       | resume.test.ts, now named in the row |

Stale comments in `scope-lifetimes/{body,late,context}.test.ts` are rewritten.

To keep the suite under 3 minutes, fewer cases run: the two long properties of block-machines/for.test.ts run 50 cases each (was 100), and the MOD-04 test of signal-model/runtime.test.ts runs 99,936 lists from one start (was 199,872 from two).

Each row below: a break in `packages/brumate/src` that no named test failed on, and the test that fails now. All breaks are removed.

| row                | break                                                                                    | failing test                                    |
| ------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------- |
| BLK-02             | `#key` renders again when the key is equal                                               | block-machines/key.test.ts                      |
| BLK-03             | a dynamic tag remakes its element when what it reads changes                             | block-machines/tag.test.ts                      |
| BLK-05             | a second `fill` renders `#client` again                                                  | block-machines/client-once.test.ts              |
| BLK-09             | a removed windowed row keeps its scope                                                   | block-machines/window.test.ts                   |
| BLK-11             | windowed list renders the wrong rows                                                     | block-machines/window.test.ts, `resume.test.ts` |
| BLK-15             | a rejected load is reported again                                                        | block-machines/reject-once.test.ts              |
| BLK-17             | a started load leaves a rejection unhandled                                              | block-machines/started.test.ts                  |
| SCP-01, 04, 20     | cleanup or stop order; a closed scope reports an error                                   | block-machines/closed.test.ts                   |
| SCP-10             | passed children lose their scope                                                         | block-machines/passed-children.test.ts          |
| ORD-11             | a closed scope still updates                                                             | update-order/closed-scope.test.ts               |
| ORD-12, 20, 21     | writes that wait for code run twice; a loading memo is not pending; an old stream writes | update-order-gaps/waiting.test.ts               |
| ORD-13, 16         | a write after `await` or in an async effect loses its run                                | update-order-gaps/own-writes.test.ts            |
| ORD-23             | memo rank numbers are reversed                                                           | compiler-stages/rules.test.ts                   |
| ORD-24             | children inserted into a provider read the old context                                   | `resume.test.ts` (existing)                     |
| RES-02             | shared references between stream records are lost                                        | resume-roundtrip/stream-refs.test.ts            |
| RES-08, 12         | late scopes run no memo refresh; a catch record replaces other blocks                    | resume-roundtrip/late-records.test.ts           |
| STR-03, 13         | a memo computes on each read; an aborted request sends a late body                       | server-streaming/streaming.test.ts              |
| TPL-12             | detached entries are never swept                                                         | block-machines/swept.test.ts                    |
| CMP-07             | no memo is unread                                                                        | compiler-stages/rules.test.ts                   |
| CMP-08, 18, 21, 22 | the four rules of the file header                                                        | compiler-stages/rules.test.ts                   |
| CMP-11             | every hash is equal                                                                      | compiler-stages/rules.test.ts                   |
| CMP-23             | `-=` compiles to `+`                                                                     | compiler-stages/rules.test.ts                   |
| REQ-06             | `parseCookies` throws on a bad escape                                                    | server-services/cookies.test.ts                 |

For CMP-17, CMP-05, CMP-13, STO-01/03/04, NAV-01/02, SVC-01..03, RES-01 and MOD-01/02/05/06 a break failed an existing test, so no test was added.

Test names in rows, changed: `it.fails` wording and stale filters removed where the bug is fixed. `resume-roundtrip/known-gaps.test.ts` is now `cycle-order.test.ts`.

### Bug found, not fixed

`#key` has no record of the key the server rendered. On a resumed page the first write renders the body again, also when the key is equal (`it.fails` in block-machines/key.test.ts). Proposed fix node: `key-resume-equal`.

### Rows not checked

| row                    | what is known                                                                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORD-25                 | tests exist (signal-model, reads.test.ts); not broken                                                                                                           |
| STR-02, 10, 12         | tests read; no break for these rows alone                                                                                                                       |
| BLK-16                 | code-loads.test.ts not broken                                                                                                                                   |
| TPL-03                 | pages.test.ts not broken                                                                                                                                        |
| TPL-08, 14, RES-09     | existing guard only; not broken                                                                                                                                 |
| CMP-06                 | a broken plan failed "has no cycle"; the root-cover half not broken                                                                                             |
| CMP-10, 12, 15, 16, 20 | not broken                                                                                                                                                      |
| CMP-19                 | rewrite.test.ts not shown to check it; no real break tried                                                                                                      |
| MOD-03, 04             | not broken                                                                                                                                                      |
| STO-02                 | provider-store.test.ts does not check the browser-rendered provider; the row now also names `stores.test.ts`, which fails when the client `toStore` is not kept |

So the acceptance "each row names a test that fails when its statement is broken" is not shown for these rows.

## Deviations

- Edits outside the owned paths, all to remove stale comments or exclusions: `compiler-runtime/{held-errors,stale-reads,load-starts}.test.ts`, `request/codecs.test.ts`, `template-markers/{pages.test.ts,markup.ts}`.
- `block-machines/harness.ts`: `prepare` writes extra files that are not `.brm` as they are.

## Stubs left

- None.

## Gotchas

- STR-13 is guarded twice (the queue closes, and `stopped()`); removing one alone fails nothing.

## Proposed learnings

- Break the code before naming a test as the cover of a row | several named tests passed with the statement broken | packages/brumate/test/property | no

## Verification

- `vitest run property --maxWorkers=2` in `packages/brumate`: 93 files, 380 pass, 5 expected fail, 169 s (load average about 3.6).
- `lint` (warnings only), `format:check`, `typecheck` (after `build`) pass.
- No file under `packages/*/src` changed. `pnpm test` for the whole repo, e2e and bench not run.

## Size

- Estimated M, actual L. Many named tests did not fail on a break, and each needed a new test.
- Risk estimated low, measured low. Only tests and docs change.
