---
'brumate': patch
---

Fix `parseCookies` dropping a cookie named like an `Object.prototype` member, such as `toString` or `constructor`, and reading a missing cookie of such a name as an inherited function.
