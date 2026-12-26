---
'brumate': patch
---

When a block closes, the cleanup of a component or row runs after the cleanups of everything inside it.
Siblings run in the order of the markup, also after rows moved, whether the server rendered the block open or the browser opened it.
The content of a `#portal` counts where the block is written, also when its target changes.
