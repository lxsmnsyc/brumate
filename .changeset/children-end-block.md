---
'brumate': patch
---

Children in a component that the browser renders now show current values when a component inserts them again. A render after the first one reads each value from the state, also for a `#template` or a function that the children call. Before, children that call a `#template` or a function kept the values of their first render.

Children that end in `#key` or `#portal` now show current values on a page that the server rendered, when the browser already has each value that the body reads. The range of these two blocks stopped before their body. Else the server page behaves as before.
