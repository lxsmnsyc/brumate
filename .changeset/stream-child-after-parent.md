---
'brumate': patch
---

Fix a `#loading` body inside another `#loading` body that arrived before the body around it: its swap found no marker and the fallback stayed. The stream sends a body after the body that holds its marker.
