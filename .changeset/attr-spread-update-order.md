---
'brumate': patch
---

Fix an update of an element that mixes attributes and spreads: it writes them in markup order again, so a later spread wins over an attribute that changes, and the `class` of an attribute adds to the `class` of a spread that changes.
