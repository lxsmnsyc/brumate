---
'brumate': patch
---

A `$client` callback in a `#loading` or `#defer` body that streams in now runs once, and an event on an element of such a body now reaches its handler. Before, both failed when the client code had loaded before the body arrived.

A loader that stops no longer runs its `$client` triggers. Before, a `stop` and a `start` before the client code had loaded ran a `load` callback twice, also on a page with no streamed body.
