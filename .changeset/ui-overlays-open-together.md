---
'@brumate/ui': patch
---

Two modals, or a modal and a popover, that one handler opens now stack as two presses stack them. The top one takes focus, Escape closes one and then the other, and the page is no longer left inert.
