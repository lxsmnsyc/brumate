---
'brumate': patch
---

Fix a keyed `#for` with repeated keys: an update keeps one row for each occurrence of a key, matches the old rows of the key to the new ones in order, and closes the old rows that are left over.
