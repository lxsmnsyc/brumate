---
'brumate': patch
---

The first write on a resumed page no longer renders the body of `#key` again when the key is equal, so the body keeps its state. The server now runs the key expression once for each render and puts a primitive key in the HTML, so a key must not read a value that only the server may see. A key that is an object that no slot of that scope holds still renders the body again on the first write.
