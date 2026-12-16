---
'brumate': patch
---

Fix a component with no signal, event or binding that the browser renders in a block: its scope now goes when the block closes, so opening and closing the block no longer adds a scope each time.
