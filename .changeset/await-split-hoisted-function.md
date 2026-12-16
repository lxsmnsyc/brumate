---
'brumate': patch
---

Fix a function declared before `await $memo(...)` that uses a name declared after it, in a component that the browser renders: the function no longer throws `ReferenceError`, as on the server.
