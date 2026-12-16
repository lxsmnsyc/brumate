---
'@brumate/ui': patch
---

Fix `tryParseColor` accepting a number that overflows (`hsl(1e999, 0%, 0%)`) and `toSpace` giving an infinite saturation for a color of a tiny chroma.
