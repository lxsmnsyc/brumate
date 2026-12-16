---
'brumate': patch
---

Fixes `rateLimit` counting two different requests in one counter when their key and target joined to the same text. Key `"a b"` on route `"c"` and key `"a"` on route `"b c"` now count apart. A custom `store` sees new counter names, each a JSON array of the key, the target and the window number. The docs do not describe the old names.
