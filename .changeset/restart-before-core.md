---
'brumate': patch
---

A page that stops the loader and starts it again before the core has loaded keeps reading the records that stream in, so a promise prop settles.
