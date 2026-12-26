---
'brumate': patch
---

A form that posts to a server function, with or without `$action`, now sends the name and value of the clicked button in Chrome and Edge 111. Before, with scripts on, the function did not get them. In those two browsers, an image button sends its name and value instead of `name.x` and `name.y` (nothing without a name), and a submit input with a name and no `value` sends an empty string.
