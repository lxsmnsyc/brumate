---
'brumate': patch
---

A component in the fallback of a streamed `#loading` or `#defer` block is destroyed, and runs its cleanups, when the body takes its place. The content of a `#portal` in that fallback now leaves with it. A cleanup runs after the markup of the fallback has left the page.
