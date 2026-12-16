---
'brumate': patch
---

Fix a memo that computed with one input new and one old. A handler that wrote a signal and then read a memo of it started a second walk of the memos of the scope from inside the first. The second walk computed a later memo, such as a sum of two memos, before its other input had run. Each memo now computes once, in rank order, with settled inputs.
