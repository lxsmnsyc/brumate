---
milestones: ["0.4.0", "0.4.1", "0.4.2", "0.4.3", "0.4.4", "0.5.0", "0.5.1", "0.6.0", "0.6.1", "0.6.2", "0.7.0", "0.7.1", "0.7.2", "0.8.0", "0.8.1", "0.9.0", "0.9.1", "0.10.0", "0.10.1", "0.11.0", backlog]
# S, docs and chore nodes self-review; the rest, and gates, contracts, releases and hotfixes, get a fresh
# reviewer (the maintainer, 2026-10-30; this is what ran since 2026-10-27, when an inline comment hid `fresh`).
review: auto
merge:
  # The user chose auto-merge on 2026-10-26. The orchestrator merges the pull requests that pass
  # plan.py can-merge, and the rest wait for the user.
  mode: auto
  method: merge
  max_size: M
  exclude: [release, hotfix, contract, gate, story]
  # Children of a story merge into its branch feat/<story id> under auto; the story PR goes to the user.
  stories: auto
branches:
  # From the 0.4.0 release (node next-branch): minor work targets `next`, hotfixes target `main`, and
  # `main` is merged into `next` after every release from `main`. `next -> main` is the promotion of a
  # minor release. No prereleases come from `next`; it only runs CI. Nodes of the 0.4.x patch
  # milestone set `target: main` in their brief.
  # After 0.7.0 merged (the maintainer, 2026-11-09): `next` is closed and each minor release gets its
  # own branch, `release/<major>.<minor>`, cut from `main`. 0.8.0 work targets `release/0.8`; `main` is
  # merged into it after every patch release from `main`.
  # After 0.8.0 merged (the maintainer, 2026-11-18): 0.9.0 work targets `release/0.9`, cut from `main`.
  # After 0.9.0 merged (the maintainer, 2026-11-25): 0.10.0 work targets `release/0.10`, cut from `main`.
  # After 0.10.0 merged (the maintainer, 2026-12-09): 0.11.0 work targets `release/0.11`, cut from `main`.
  feature: release/0.11
  fix: release/0.11
  docs: release/0.11
  chore: release/0.11
  refactor: release/0.11
  spike: release/0.11
  hotfix: main
  promote: release/0.11 -> main
  # The 0.10.1 patch (the maintainer, 2026-12-16): its fixes land on `release/0.10.1`, cut from `main`,
  # which is promoted to `main` by PR.
  patch: release/0.10.1
---

# brumate

## Outcome

The core is correct and safe to change, agents write good .brm files with a skill, @brumate/ui is ready to publish, and the client keeps shrinking. Far-off proposals stay in the graph as outlines until a milestone reaches them. From 0.9.0 (the maintainer, 2026-11-12): ship the features an app needs first; the size of the client is recorded and adjusted after.

## Acceptance

- 0.4.1: brumate 0.4.1 is published with the patch fixes, after the same checks as 0.4.0.
- 0.4.2: brumate 0.4.2 is published with the hotfixes of bugs found on `main`, after the same checks.
- 0.4.0: brumate 0.4.0 and @brumate/ui 0.1.0 are published, after `pnpm build && pnpm test && node e2e/run.mjs` passes and `pnpm --filter website check:samples && pnpm --filter website build` passes with every page of /ui complete.
- `npx brumate skill` installs the skill, and its code blocks compile in a test (done in 0.4.0).
- 0.5.0: brumate 0.5.0 is published from a `next` -> `main` promotion, after the checks of 0.4.0, with todos gzip JS before `load` (`pnpm bench`) below the 0.4.1 figure, and `await`, `#loading` and promises waiting in markup that the browser renders.
- `pnpm bench` shows the gzip JS before `load` for todos below the baseline (0.5.0 and later).

## Priorities

- must: what a release cannot ship without. 0.4.0: core correctness (the scope ID table, tests against the current compiler, the client.ts split, ordered updates, batching, fields typed early) and the .brm skill. 0.5.0 (the maintainer, 2026-11-01): the smaller client (usage-pruning-spike, bundle-urls-from-server) and the browser-async story. drop-marker-index left the must line on 2026-11-02 (debate client-restructure).
- should: what makes them useful, the ui release, and the website fixes. They can wait.
- could: the takeaways of lower value, and the spikes.
- later: the outline nodes of the backlog. Parked, never scheduled.
- From 0.9.0 the must line of a minor is its feature cut, and the size spikes are parked (2026-11-12).

## Milestones

Milestones are releases (the maintainer, 2026-10-29).

- 0.4.0: brumate 0.4.0 and @brumate/ui 0.1.0. The cut is the `depends_on` list of release-0.4. changeset-review waits for every open node of the cut, and release-0.4 waits for changeset-review. Every node done before 2026-10-29 ships here.
- 0.4.1: patch fixes of 0.4.0 behavior that add no API (the maintainer, 2026-10-31). The nodes keep `target: main` in their briefs, since the policy sends minor work to `next`, and release-0.4.1 waits for them and for next-branch. Run next-branch before any 0.5.0 node, so minor work never lands on `main`.
- 0.5.1: hotfixes of bugs found on `main` after 0.5.0 (2026-11-03): template-import-render; release-0.5.1 waits for them and syncs `next`.
- 0.4.4: the update-depth guard, a hang on `main` (2026-11-02); release-0.4.4 waits for it and syncs `next`.
- 0.4.3: hotfixes of bugs found on `main` after 0.4.2 (2026-11-02); release-0.4.3 waits for them and syncs `next`.
- 0.4.2: hotfixes of bugs found on `main` during 0.5.0 work (2026-11-02). Each branches from `main`; release-0.4.2 waits for them and syncs `next`.
- 0.5.0 (laid down 2026-11-01): the must nodes above, and the should nodes: the type audit, the agent tools, `$searchParam`, `<style global>`, the docs and ui page work. release-0.5 waits only for the must nodes. Should nodes merged into `next` by then ship; the ones still open move to 0.6.0 when release-0.5 starts. The could nodes moved to 0.6.0 on 2026-11-01.
  - browser-async is a story on `feat/browser-async`: browser-await-spike first (gate: the maintainer picks the approach), then browser-loading-fallback, promise-in-markup and loading-on, refined from the spike's outcome. One PR to `next`.
  - A promotion carries all of `next`. A 0.6.0 node that merges into `next` before release-0.5 ships in 0.5.0, and its milestone moves to 0.5.0.
- 0.6.0 (picked 2026-11-03; the maintainer asked the orchestrator to infer the cut): eight features as must nodes, `$searchParam` (search-params), `<style global>` (style-global), typed ARIA (aria-types), no event modifiers in attribute names (drop-colon-modifiers), accessibility checks in tests (a11y-in-tests) and llms.txt (llms-txt). server-on-error (`onError` in `src/middleware.ts`, asked by the maintainer on 2026-11-03) is must too. Phase 1 of the client restructure is must too, on one worker beside the features: drop-unread-memos, no-html-string-fallback, differential-render-test, then values-spike, whose go or no-go the maintainer decides; values-build stays in the backlog until then. single-child-blocks was dropped on 2026-11-03 after its debate, and static-contexts was replaced by the story context-stores in 0.7.0. Small docs and chores ride along as should nodes; on 2026-11-03 tsc-check-api, skill-tasks, dom-content-loaded and clone-remaining-bodies moved to 0.7.0 after a re-check, and six docs and ui-page nodes stay. dev-setup-in-plugin moved to 0.7.0 on 2026-11-03: `virtual:brumate/start` covers every start option but a wrapped `load`, `onError` and the stop function, and only the website needs a custom entry. release-0.6 waits only for the must nodes.
- 0.6.1 (2026-11-05, debate 0.7.0-cut): patch fixes of 0.6.0 behavior that add no API, from `main`: client-fixes, render-memos, dom-content-loaded (keeps the name `onDOMContentLoaded`) and text-field-refused-edit. release-0.6.1 waits for them and syncs `next`.
- 0.6.2 (2026-11-07): patch fixes of 0.6.1 behavior found during 0.7.0 work, from `main`: imported-function-prop and devtools-defer-failed.
- 0.7.0 (re-cut 2026-11-05, ../../debates/0.7.0-cut/debate.md): 11 features as must nodes: context-stores (`$store`), memo-guard (`$gate`), conditional-rest-spread, control-target, element types (mathml-elements and missing-attributes, counted once), graph-node-locations, skill-command-packages, popover-sizing, fieldset and is-pending-many (from the backlog). dev-dock-redesign is a should feature, since it may slip; block-styles is the reserve if a feature slips. The rest ships uncounted: the context-stores spike and children, clone-remaining-bodies, no-client-html, cold-paths-spike, split-ui-examples, coverage-script, skill-tasks, skill-blocks-typecheck and part-guides. release-0.7 waits only for the must nodes, as release-0.6 did.
- 0.7.1 (2026-11-09): patch fixes of 0.7.0 behavior, from `main`: attribute-value-case (enumerated attribute types reject valid HTML values) and rest-ref-test-wait (a resume test with a fixed wait). release-0.7.1 waits for them and merges `main` into `release/0.8`.
- 0.7.2 (2026-11-14): the Trusted Types fix for navigation and devtools markup (#517), from `main`, outside the roadmap; release-0.7.2 records it.
- 0.8.0 (cut approved 2026-11-09, ../../debates/0.8.0-cut/debate.md; 8 features after its amendments: for-leave is parked and editor-sizes is dropped): 10 features as must nodes, on `release/0.8`: dev-dock-redesign, devtools-copy, color-scheme, context-menu, popover-group-alert (counted once), derived-stores, head-rerun-scripts, block-styles (the 0.7.0 reserve, from the backlog), dev-setup-in-plugin and editor-sizes. Should, shipped uncounted: partial-route-responses, tsc-check-api, part-guides, skill-tasks, skill-blocks-typecheck, clone-remaining-bodies, no-client-html, render-memo-reads, cold-paths-spike, coverage-script, seroval-1-8 (added 2026-11-09). Could: inlining-spike, store-lens-spike, loader-preload-spike. Should fixes (moved from 0.8.1 on 2026-11-13, since 0.8.0 was not released): ref-element-writes, template-context, pending-read, children-rerender and resume-test-races; all five were still open when release-0.8 started (2026-11-15) and moved back to 0.8.1. release-0.8 waits only for the must nodes.
- 0.8.1 (2026-11-12): patch fixes of 0.8.0 behavior, from `main` after the 0.8.0 promotion. Its five planned fixes moved to 0.8.0 on 2026-11-13 and back on 2026-11-15, still open: ref-element-writes, template-context, pending-read, children-rerender and resume-test-races. Bugs found on `main` during 0.9.0 work join it; with none, release-0.8.1 closes without a release. release-0.8.1 waits for them and merges `main` into `release/0.9`.
- 0.9.0 (cut approved 2026-11-12, ../../debates/0.9.0-cut/debate.md): 9 features as must nodes after its amendments, on `release/0.9`, cut from `main` when release-0.8 ends: external-scripts, async-effects, produce-map-set, effect-copy-warning, style-scope-where, observability, style-files (a story, its spike first), module-signals and view-transitions. mcp-server was deferred to the backlog on 2026-11-18, and partial-route-responses was parked after the navigation debate (../../debates/navigation/debate.md); state-dedupe-spike (should, gated) came from that debate. skill-0-9-apis and server-components-spike (gated) are must too, uncounted; the spike was a no-go on 2026-11-19 and server-components stays parked. Should, shipped uncounted (re-cut 2026-11-19 by the maintainer): skill-blocks-typecheck, coverage-script and tsc-check-api. part-guides, clone-remaining-bodies, no-client-html and state-dedupe-spike moved to 0.10.0. release-0.9 waits only for the must nodes.
- 0.10.0 (opened 2026-11-19; cut in chat 2026-11-25, released 2026-12-09): one must story, client-scripts, on `release/0.10`. Should, all shipped: the four nodes moved from 0.9.0 (part-guides, clone-remaining-bodies, no-client-html, state-dedupe-spike), fixed-walks, state-printed-html, the `#defer` and `#template` fixes, and the docs and ui skill audits. i18n and brumate-node were dropped.
- 0.10.1 (2026-12-16, the maintainer): patch fixes of the bugs on `main` that the invariants story found, and two security fixes, with no advisory. The fixes land as commits on `release/0.10.1`, cut from `main`, and release-0.10.1 promotes it to `main` by PR. table-rows-block-markers stays in 0.11.0, since its fix is a minor. release-0.11 waits for release-0.10.1.
- 0.11.0 (cut in chat 2026-12-06, on `release/0.11` once release-0.10 ends): four must stories, outlines until refined: invariants (find the implicit invariants, prove them or find counterexamples), simplify (trim as much code as the tests allow; after invariants), perf (a general performance pass; after simplify) and browser-support (Vite's default `build.target`, since 2026-12-15; first `cover 95%, not ie 11`). release-0.11 waits for all four.
- backlog: outlines, refined when a release takes them. Large features are outline stories (`type: story`); refining one means writing its children, which merge into `feat/<story id>`, and the story is one PR to its target.

## Constraints

- Size is recorded, not a gate, from 2026-11-12 (the maintainer: "size doesn't matter currently, we can make adjustments after we've shipped what needed"). Every core change still reports the gzip size of todos (`pnpm bench --only brumate --scenario todos`) in its outcome. Before that date size came first, within 0.3 kB; older briefs that say so are read as "report it".
- Breaking changes are fine, with no deprecation periods.
- client.ts is split (split-client-runtime) before the nodes that rewrite it. website/src/ui.ts is an append-only list of one line for each page, so it is shared, not split.
- batching (the `flush()` audit) and element-checks (the caller fixes of the stricter check) sweep many parts of @brumate/ui. plan.py warns that a part is edited by four nodes or more. The edges order them: element-checks runs after the parts are rewritten.
- Writing follows the plain-writing skill.
- Client restructure (../../debates/client-restructure/debate.md): only settled-memo-merge runs before 0.5.0; the rest follows its must line on one worker. Until values-build lands, the browser-async children keep pending and fallback state in scope slots, not new hold-back helpers. At equal size, simpler wins (the maintainer, 2026-11-02).

## Non-goals

- Moving packages/ui to its own repository.

## Verification

- Reviews: every pull request that changes code gets one fresh reviewer (the pr-review skill), whatever its size. Docs, chore and test-only nodes may be reviewed by a fresh agent that the worker spawns itself; a reply without a review verdict counts as unreviewed. At most 3 workers run at once (`plan.py ready --max-parallel 3`), since more make the ui suite flaky under load.

- Fast check (safe in parallel worktrees): `pnpm lint && pnpm format:check && pnpm typecheck`, then the tests of the node.
- Full check (after merging): `pnpm build && pnpm test && node e2e/run.mjs`, about 10 minutes, with Chrome. `pnpm bench` runs one at a time (exclusive: bench).

## Numbered resources

- Compile error codes (BRMnnn), assigned once in brumate-check.

## Sources

- [Proposals](../../proposals.md), and the review of the parts against Terracotta and Headless UI on 2026-10-26.

## Coverage

Each item of the proposals maps to one node, or to built work:

- Syntax: named view transitions -> view-transitions; long lists -> built (`parseWindow`); streaming lists -> streaming-lists; styles in blocks -> block-styles; external scripts -> external-scripts; reveal order of `#defer` -> defer-reveal; server components -> server-components-spike, server-components
- Reactivity: async effects -> async-effects; `$produce` with maps and sets -> produce-map-set; effects that only copy signals -> effect-copy-warning; ordered updates -> ordered-updates; batching -> batching; one table of the fields with scope IDs -> scope-id-table; fields typed before the code loads -> fields-typed-early
- Data: worker functions -> worker-functions; offline pages -> offline-pages; observability -> observability
- Routing: state in the URL -> search-params
- Server: idempotent calls -> built for forms, keys -> call-keys; two-way realtime -> realtime
- Tooling: content mappers -> content-mapper (#3); tests against the current build -> tests-current-build; what ships in the editor -> editor-sizes (dropped 2026-11-11: it needs a bundler in the language server); devtools -> built except history -> devtools-history; workbench -> built steps 1 to 3, step 4 -> workbench-stories; accessibility checks in tests -> a11y-in-tests; embedding -> embedding
- Agent support: the skill -> brm-skill; llms.txt -> llms-txt; copy in the devtools -> devtools-copy; brumate check -> brumate-check; the tasks -> skill-tasks; an MCP server -> mcp-server
- Compiler: steps 1 and 2 -> built (#147, 4d1d0f14, 624e210b); step 3 -> partly built, the rest -> clone-remaining-bodies, no-client-html (drop-marker-index dropped 2026-11-12); step 4 -> values-spike (no-go, 2026-11-03), values-build (dropped); fixed walks -> fixed-walks; inlining and constant folding (2026-10-26) -> inlining-spike, inlining-build
- Client size (2026-10-30, after perf-pass-0.4): prune the runtime by use -> usage-pruning-spike; fewer files and no preload helper -> loader-preload-spike; the compiled update table as direct calls -> merged into values-spike, values-build (debate client-restructure)
- Client restructure (debate client-restructure, 2026-11-02): one settled-memo mechanism -> settled-memo-merge; unread memos -> drop-unread-memos; no HTML string bodies -> no-html-string-fallback; both render paths compared -> differential-render-test; value functions -> values-spike, values-build
- Library: Headless UI phases 0 to 7, components from packages, nested TransitionChild -> built; leave animations for `#for` -> for-leave; takeaway 1 -> docs-generator and the four docs-* nodes; 2 -> popover-sizing; 3 -> fieldset; 4 -> context-menu; 5 -> color-scheme; 6 and 9 -> popover-group-alert; 7 and 8 -> part-guides; 10 -> feed; internationalization -> i18n; images -> images; Markdown with components -> markdown-plugin
- Types (2026-10-26): brumate has no element, markup or component type -> element-types, element-checks; as.ts is unsound and opaque -> as-sound; the parts fall back to `any` for values -> ui-generics
- Polymorphism and ref (2026-10-26): props types -> props-types-main (#245); `as` on more parts -> as-controls, as-collections; ref forwarding -> built (#243), its visible gap -> visible-forwarded-ref
- Website: the home link, the shop demo, highlighting, the error section -> website-fixes; the docs of @brumate/ui -> docs-*; a guide to props types -> props-types-main; the code examples -> code-examples; a landing page -> ui-landing; `$client` in markup that the browser renders -> client-markup-docs

## Open questions

- for-leave waits for a goal debate: keep it, replace it with one mechanism for every block, or drop it.
- Should the Order section of the proposals become a link to this roadmap?

## Gates

- split-client-runtime: the layout change was approved by the user on 2026-10-26. The gate stays for a review of the split before the nodes that build on it start.
- props-table, once docs-generator freezes it: the user reviews the page format before the docs nodes start.
- values-spike and inlining-spike: the user decides go or no-go.
- browser-await-spike: the user picks one of the three approaches before the other children of browser-async are refined.
- release-0.5: the user merges the promotion and the Version Packages pull requests.
- server-components-spike and the spike of style-files: the user decides go or no-go.
- release-0.8.1 and release-0.9: the user merges the promotion and the Version Packages pull requests.
- usage-pruning-spike and loader-preload-spike: the user decides go or no-go. values-spike is an experiment with gates fixed in ../../debates/client-restructure/debate.md (approved 2026-11-02); the user decides go or no-go. direct-update-calls is merged into values-spike and values-build.
