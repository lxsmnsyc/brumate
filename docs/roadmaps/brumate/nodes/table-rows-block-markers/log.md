# Log: table-rows-block-markers

- Base 229a038e (feat/invariants). TPL-02 `it.fails` changed to plain `it`: `npx vitest run test/property/template-markers/pages.test.ts -t TPL-02` in packages/brumate fails with "Start markers of b have no end in the same parent" and "End marker <!--/b--> closes nothing". Bug proven.
- Checked each pair against parse5 7.3.0 (`parseFragment` + `serialize`). Wrapped: table>tr/td/th/col, tbody|thead|tfoot>td/th. Closed or moved: td|th|caption > table parts, colgroup > non-col, option>option|optgroup, optgroup>optgroup, select>select, rt|rp > rb|rt|rp|rtc.
- New code BRM219 (wrappers). The closes/moves cases extend BRM185.
- Resumed after the restart. Compared every parent and child pair of the rules with parse5: added `rb` and `rtc` parents. Table parts inside `select`, `option` and ruby parts are dropped by the parser and are not reported (no block gets two parents from them).
- e2e: added a plain `#for` of `<tr>` in `<tbody>` to the table section of `examples/ui`. `node e2e/run.mjs --only ui`: 62 passed.
- `pnpm test` under load: 151 differential failures (port 3000) and 2 scope-lifetimes failures. Alone: differential 670 passed, scope-lifetimes 5 passed in 3 runs.
