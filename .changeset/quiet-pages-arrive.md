---
'brumate': patch
---

A client navigation to a page whose root component renders no `<html>` shows its `#loading` fallbacks, then their bodies. The fallbacks stayed before, with the error `The page stopped loading before this part arrived`. `visit` of `brumate/testing` also shows the fallbacks of such a page, and no longer waits for every body.
