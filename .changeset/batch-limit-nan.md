---
'brumate': patch
---

`batched` throws a `TypeError` at creation for a `limit` that is not a positive integer. A `NaN` limit made every call hang.
