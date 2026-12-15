# Outcome: invariants-request-handling

## Built

- `packages/brumate/test/property/request/`, 39 tests in six files and a shared `shapes.ts`, all on the helpers of `test/property/support/`:
  - `cross-site.test.ts` (REQ-01): `isCrossSite` against a model of the rules of `reference-security.md` (Origin, `null`, the `origins` list, request URL, `Host` and `X-Forwarded-Host`, `Sec-Fetch-Site` only without `Origin`); a refused call or action post answers 403 and runs neither middleware nor function.
  - `kept-page.test.ts` (REQ-02): sequences of requests with and without nonces (with `&`, quotes, `$` patterns) against a kept page; no earlier nonce in body or headers, a leaking page (meta, script text, header) renders again each time, a clean page is served from the store with the new nonce.
  - `skew.test.ts` (REQ-03): calls, forms and form results, build in header or `__build`, any referer: 404, 409 with the server build, or 303 back, as the deploy docs say; `#defer` requests of another build get 409; actions of another build get 303; the build probe answers 204.
  - `page-errors.test.ts` (REQ-04, `safeError` and `caught`): a compiled page with a `#try` that reads a throwing function and a memo that throws and is read by a handler; in production the HTML and the state hold the message of a `ServerError` or the generic message, never the message, cause, nonce or stack of another error; in development the real error shows and no stack is sent. A mutation of `safeError` to pass `error.message` fails two tests.
  - `errors.test.ts` (REQ-04): twelve shapes of thrown value (plain, typed, string, object, null, with status, fake `ServerError`, custom stack, cause, `AggregateError`, nonce in the message, throwing getters) plus `ServerError`, through a call, a form post, a streamed rejection and a route with `_error`; a `ServerError` sends its message and status, anything else gives 500, the generic message, no secret, no stack, one `onError` call.
  - `codecs.test.ts` (REQ-05, REQ-06): `parsePath`/`formatPath` round trip and safety; `parseSubmission` never throws and leaves `Object.prototype` alone; `parseCookies` never throws and reads back `serializeCookie` output.
- The cross-site model has three answers (same, cross, either) because the doc is host-based and silent on scheme, port, trailing dot, case of a listed origin and odd `Sec-Fetch-Site` spellings. It covers case variants, default and other ports, IPv6, trailing dot, paths, userinfo, `Host` with a port, and PUT, PATCH and DELETE (a call answers only POST, so they get no answer and run nothing). A mutation of `isCrossSite` to compare `hostname` fails three tests.
- `kept-page.test.ts` also sends a real `content-security-policy` header with the nonce, and a compiled `#loading` page whose late chunk is kept; a test checks that this page is a cache hit, so the property is not empty. A `#defer` answer is not tested on a kept page: `renderRoute` keeps a page only when `event.kind === 'page'`, and a `#defer` request has kind `defer`, so it is never kept.
- `skew.test.ts` sends the build in the header and in `__build` with different values; the docs name no precedence, so the answer may be 404, 303 or 409 there.
- `inventory.md`: REQ-01 to REQ-04 now say `invariants-request-handling`; rows REQ-05 and REQ-06 added for the codecs.
- No file under `packages/brumate/src` changed.

## Proof

Not a fix node.

## Deviations

- Two rows added to the inventory (REQ-05, REQ-06) for the 2026-12-14 codec scope.
- The "one status" half of REQ-04 is checked as: the answer has the status of the `ServerError` or 500 on every surface. A response holds one status by construction, so no test looks for two.
- A path that starts with an index, such as `[0]`, is not in the round-trip domain: `parsePath` refuses it, and `groupIssues` only formats paths that start with a key. This is by design, not a finding.

## Stubs left

- None.

## Gotchas

- Proposed fix node `cookies-prototype-names` (area: runtime/cookies.ts). Input: a `cookie` header `toString=x`, or any name in `Object.getOwnPropertyNames(Object.prototype)` except `__proto__`. Expected: `parseCookies` returns `{ toString: 'x' }`, as `serializeCookie` accepts the name and `setCookie` stores it. Found: the cookie is dropped, because `parseCookies` tests `name in result` on `{}`. Pinned by the `it.fails` test "reads back a cookie whose name is a member of Object.prototype" in `codecs.test.ts` (seed 20261209). Fix: use `Object.hasOwn`, or a null-prototype object; the `__proto__` test next to it must keep passing.
- When the fix lands, remove `it.fails` from that test.
- `oxlint` needs `vitest/no-conditional-expect` disabled in model-driven files; `pnpm lint` at the root does not parse in worktrees, so run `pnpm exec oxlint packages/brumate/test/property/request`.
- `pnpm --filter brumate build` is needed before `typecheck` in a fresh worktree.

## Proposed learnings

- A property over request handling builds its model from the doc page, not from `server.ts` | a model copied from the code cannot find a wrong rule | packages/brumate/test/property/request | no

## Verification

- `pnpm --filter brumate test property/request` (default 100 runs): 6 files, 38 passed, 1 expected fail, 1.5 s.
- `FC_RUNS=2000 pnpm --filter brumate test property/request`: 38 passed, 1 expected fail, 2.3 s (the streamed-page property is capped at 150 runs, since each run waits for a timer).
- Mutations, each restored with `git checkout -- packages/brumate/src/runtime/server.ts`: `safeError` passing `error.message` fails 2 tests; `isCrossSite` comparing `hostname` fails 3.

- `pnpm exec oxlint packages/brumate/test/property/request`: clean. `pnpm exec oxfmt --check` on the folder and `inventory.md`: clean. `pnpm --filter brumate typecheck` (after build): pass.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
