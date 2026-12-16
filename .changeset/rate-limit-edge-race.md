---
'brumate': patch
---

Fix a rate limit with a slow store: a call right after a window edge now waits for the counts of this process that are still on their way to the store, so two calls in 1 ms no longer pass with `max` 1. The docs and the doc comment of `rateLimit` state the bound, up to `2 * max - 1` calls in a span of one window.
