---
'brumate': patch
---

Fix a memo with `await` that reads an earlier memo in a component that the browser renders: the read gets the value of the earlier memo, as on the server, and not its handle.
