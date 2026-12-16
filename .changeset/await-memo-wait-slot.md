---
'brumate': patch
---

Fix two or more `await $memo(...)` in a component that the browser renders: each memo that no update reads now waits on its own slot, so each shows its own value and not the first one.
