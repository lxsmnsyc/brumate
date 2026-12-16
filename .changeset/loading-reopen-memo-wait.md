---
'brumate': patch
---

Fix a `#loading (memo)` block that the browser opens or resets while its memo loads: it shows the `#else` body until the latest load settles, and not the old value. A block that opens while the memo holds an error sends the error to the nearest `#try`, which shows its `#catch` body. A first load that a newer load replaced no longer decides when the body shows, and its error is dropped.
