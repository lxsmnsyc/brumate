---
'brumate': patch
---

A server build that finds no `.brumate/hints.json` now warns "Build the client first" once, also when it is a build of an environment and only calls `render()`. Before, only a build with `build.ssr` warned, and the pages loaded no client code without a message.
