# Log: invariants-cover-gaps

- Gaps of the brief: broke the code, added or sharpened a test, restored the code.
- Found one bug: `key` re-renders on the first write of a resumed page. Pinned with `it.fails`.
- Audit of the other rows by mutation. Stopped on the orchestrator's request. Unchecked rows are in outcome.md.
- Two mutation scripts must not run at once: they edit the same source files.
