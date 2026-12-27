---
'brumate': patch
---

A component that the browser renders and that inserts its children again, such as a `#portal` that moves to a new target, now shows the current values in them. A `#portal` in those children is no longer added again on each move. Client navigation that keeps a layout now adds the `#portal` content of the new routes, and removes that of the old routes. Children that call or name a `#template` or a function are not covered: in a block that the browser rendered, they keep the values of their first render.
