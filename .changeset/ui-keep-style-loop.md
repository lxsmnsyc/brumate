---
'@brumate/ui': patch
---

Two fixes for overlays:

- Opening an overlay no longer freezes the page in Chrome 111, which rewrites a length such as `123.45678901px` to `123.457px`.
- In every browser, the `max-height` of a `Popover` follows its trigger again. It could stay at its first value, and the overlay then reached past the viewport.
