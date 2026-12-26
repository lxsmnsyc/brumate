---
'brumate': patch
---

A component in the `#else` of a `#for` or `#repeat` is destroyed, and runs its cleanups, when rows take the place of the fallback. When that `#else` holds a list, the new rows now show in place of its items. A `$client` callback does not run for a component that left the page before it, such as one in the fallback of a `#client ('load')` block.
