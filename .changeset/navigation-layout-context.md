---
'brumate': patch
---

A route that a client navigation brings into a kept layout now reads the contexts of the components around the slot, such as `<Frame>{children}</Frame>`. Functions from those contexts work when the route passes them on, and a store that the route keeps in a variable is the store of the layout, so `set`, `get` and `subscribe` reach it. A store of `store()` or `bridge()` in an array, a `Map` or a `Set` of a context value is still a copy there, and the development build warns once. Put such a store under a key, or use `$toStore`. A navigation now replaces the whole page when a layout shows one slot several times, such as `{children}` in a `#for`, instead of putting every route in the first place. The navigation no longer runs a `$client` callback of a kept layout from the head of the new page, which logged an error.
