# Log: invariants-request-handling

- 2026-12-16: Read the brief, the property-harness and inventory outcomes, `server.ts` request code, `forms.ts`, `submission.ts`, `cookies.ts`, and the security, skew and routing docs. No test existed under `test/property/request/`.
- Oracles come from `website/docs/reference-security.md` (cross-site rules, errors), `website/docs/deploying.md` and `server-protocol.md` (skew), `routing.md` line 320 (kept pages and nonces) and the doc comment of `parsePath`. Each test names its doc line.
- The cross-site model was written as a table of the doc rules, and a host header set on a `Request` reaches `isCrossSite` in Node, so the host rules are tested.
- Pages are driven through `handleRequest` and `handleRoute` with a memory cache store. Errors go through `handleRequest` (calls, form posts, streamed rejections) and `handleRoute` with an `_error` view.
- One counterexample: a cookie named like a member of `Object.prototype` (such as `toString`) is dropped by `parseCookies` because of `name in result`. Pinned with `it.fails` in `codecs.test.ts`.
- Not tested: `serializeCookie` with a lone surrogate throws `URIError` from `encodeURIComponent`. The value comes from the app, not the request, so it is not a codec property of request input.
- `oxlint` flags `vitest/no-conditional-expect` for model-driven branches, so each file disables it at the top with a reason.
- 2026-12-16 review round: added `page-errors.test.ts` (compiled page, `safeError` and `caught`, production and development), widened the cross-site generators with a three-answer host model, more error shapes in `shapes.ts`, a real CSP header and a streamed kept page, the build in header and query with different values. Two source mutations (`safeError`, `isCrossSite`) failed the new tests and were restored.
