---
'@brumate/ui': patch
---

Two modals or popovers that are open in an `#offscreen` body stay usable after it hides and shows again. The top one takes focus and Escape closes it, where before both were `inert`.
