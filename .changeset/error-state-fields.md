---
'brumate': patch
---

Fix an `Error` that the server sends to the browser keeping its own fields and its `cause`. The page state, the records of a `#loading` body and the answer of a server function now send an error with its class, name and message only, as the serialization reference says. A `cause`, the `errors` of an `AggregateError` and the other own fields are no longer sent, so a wrapped database or HTTP error does not put its details in the page. In development, the error of a memo that fails, the error of a `#catch` and the reason of a rejected promise prop still go whole, for debugging and the dev dock. Cached results keep their errors whole on the server.
