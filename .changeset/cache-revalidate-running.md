---
'brumate': patch
---

Fixes a `cached` call that starts after `revalidate(tag)` joining a run that began before it and getting its old value. The call now starts its own run.
