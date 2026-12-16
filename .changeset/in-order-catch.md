---
'brumate': patch
---

Fix the page that the server renders in order (for crawlers): a `#try` inside a `#loading` body shows its `#catch` when its body fails, as the streamed page does, and not the `#loading` fallback.
