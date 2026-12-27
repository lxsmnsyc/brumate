# Log: invariants-block-machines

- 2026-12-16: read the brief, the harness outcome, the scope-lifetimes outcome and the BLK, SCP-16, SCP-20, ORD-21 and RES-12 rows. Reused the `prepare` and `open` idea of scope-lifetimes in `block-machines/harness.ts`: one compile per page, one open per case.
- The server `render` streams `#loading` bodies. `open` appends the chunks (runs the swap scripts) before the loader starts, so the page is a finished server render.
- The loader of one case must stop before the next opens, or an old loader handles clicks of the new page. `open` stops the previous page.
- A server render of a throwing body shows a generic message ("The page could not render this part"). The `#try` model uses it for a server-rendered catch body.
- Probed: a `#try` whose body has only a binding that throws on an update ships no `#catch` code (`tryCatchesClient` in `graph.ts` lists handlers, effects, `$client`, async memos, components, memo reads). The error goes to `brumate:error`. Pinned.
- Probed: a block that opens (or resets) while its memo loads shows the stale body and no fallback. Pinned.
- Probed: a block that opens while its memo holds an error does not open; the error goes to `onError`. Pinned.
- Probed: the top-level text of a browser-rendered `#offscreen` body comes back when a write reaches it while hidden. Pinned. A server-rendered body is fine.
- A repeated key in `#for` shows one row per place for new items, on the server and in the browser. The inventory (BLK-08) says "keeps its item once", which holds for kept items only. The test checks that the two paths agree. No fix node, only a note.
- Not covered (see outcome): dynamic tag (BLK-03), `#client` (BLK-05), `#defer`, windowed lists (BLK-11), `give` (BLK-14), swap during resume.
