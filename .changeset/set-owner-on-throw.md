---
'brumate': patch
---

Fix the owner of a component in the browser: if a child component throws before it makes its scope, the next component with a module is no longer owned by the parent of the one that threw.
