---
'brumate': patch
---

Fix `reset` of a `#catch` in a resumed page when the server held the error of a memo: the page sends the error of a memo that the markup reads, so `reset` shows the `#catch` again while the memo still fails, not an empty element.
