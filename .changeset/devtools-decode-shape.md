---
'brumate': patch
---

Fix `decodeServerRecord` returning a non-object for a dev header such as `0`, `null` or `[]`. It now returns `undefined`.
