# Outcome: invariants-inventory

## Built

- `docs/roadmaps/brumate/nodes/invariants-inventory/inventory.md`: 144 rows with id, statement, source, area, check, covering child and existing guard. Written from reading `runtime/client/*`, `runtime/server.ts`, `analyze.ts`, `graph.ts`, `plan.ts` and `codegen/*`. Line numbers are approximate; the function name is the stable key.
- Row count per area: order 24, scopes 21, resume 12, stream 14, blocks 17, markers 13, compiler 24, model 6, request 4, stores 4, navigation 2, services 3.
- Every client module and the listed compiler stages appear in a row or in "Modules with no invariant found" (`page.ts`, parts of `errors.ts`, `handlers.ts`, `codegen/markup.ts`, `rewrite.ts`, `analyze.ts`).

## Deviations

- 13 rows have no covering child. Proposed new children (the orchestrator adds them; no brief was edited):
  - `invariants-request-handling`: REQ-01 to REQ-04 (cross-site check, nonce never in a kept page, skew, error answers) in `server.ts` request code.
  - `invariants-stores-and-guesses`: STO-01 to STO-04 and RES-10 (`store.ts`, `guesses.ts`, `search.ts`).
  - `invariants-navigation`: NAV-01, NAV-02 (`navigate.ts`).
  - `invariants-server-services`: SVC-01 to SVC-03 (`batch.ts`, `cache.ts`, `rate-limit.ts`). Lowest priority.
- Some rows are assigned to a child whose brief does not name that file: ORD-14, ORD-16 to ORD-18 and BLK-16 to update-order; SCP-16 and SCP-20 to block-machines; STR-12 to update-order. Check the fit when the children start.
- Modules outside the story scope (devtools, forms, produce, rpc, router, loader and others) were not read for invariants. `forms.ts`, `produce*.ts` and `rpc.ts` are candidates for a later round.

## Gotchas

- "Existing guard" was filled from test file names and a quick read, not by running them. The guard for ORD-10 has no confirmed file name.
- Rows marked "none" may have partial coverage in `resume.test.ts`, which is large.

## Verification

- Docs only. No source change. Row counts checked with grep.

## Size

- Estimated S, actual S to M: the reading took more than a document of this length suggests.
- Risk estimated low, measured low.
