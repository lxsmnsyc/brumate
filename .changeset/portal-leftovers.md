---
'brumate': patch
---

- The content of a `#portal` or a `#head` in children is removed when the block that inserts the children closes.
- A new target of a `#portal` in children that are not shown renders nothing.
- Client navigation removes the content that a route put into a portal target of a layout that stays.
- Children in a `#template` that a handler or an effect renders show current values when they are inserted again.
- A `#portal` in children that are inserted in two places keeps one content for each place, and removes it with that place.
