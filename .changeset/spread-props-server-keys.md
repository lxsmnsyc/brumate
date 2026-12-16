---
'brumate': patch
---

Fix a spread onto a component that changes in the browser: a prop that the server spread and the spread later drops becomes undefined, as for a prop that the browser spread.
