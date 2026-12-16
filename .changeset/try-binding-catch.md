---
'brumate': patch
---

Fix a `#try` whose body holds client code only as a binding that calls a function, such as `{check(v)}`. It now ships its `#catch` body, so a throw in the binding after a write shows the `#catch` body and no longer only fires `brumate:error`.
