---
'brumate': patch
---

Fix `$client` callbacks of a component that waits at `await $memo` in a block that the browser opens: they run after the body is in the page, and not for a body that the block dropped. They started when the component's own memo settled.
