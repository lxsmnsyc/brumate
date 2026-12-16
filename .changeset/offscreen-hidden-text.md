---
'brumate': patch
---

Fix the top-level text of a hidden `#offscreen` body that the browser rendered: a write while the body is hidden no longer shows in the page, and the text shows the current value when the body shows again.
