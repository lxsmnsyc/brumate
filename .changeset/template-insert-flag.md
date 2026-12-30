---
'brumate': patch
---

- A `#template` with no state shows its markup again in a production build, not `[object Object]`.
- In a component that awaits a promise, a dynamic tag's component gets new props in a production build.
