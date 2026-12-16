---
'brumate': patch
---

Fix a failed code load of a call or handler that waits behind an earlier one: it no longer fires `unhandledrejection` in the browser. The caller still gets the error.
