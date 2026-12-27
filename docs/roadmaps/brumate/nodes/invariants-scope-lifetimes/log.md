# Log: invariants-scope-lifetimes

- Effects never run at load (docs: first run after a change), so `$effect` alone has no cleanup to count. The host page uses a `$client(..., 'load')` callback for the lifetime and an `$effect` that a click on a tick button starts. The `load` trigger warns "runs before any interaction", which `pages.ts` filters out.
- `open()` must load every component module by ID, not only the host: with one module the `$client` callbacks threw silently and no log appeared.
- Scopes are created at the first interaction for a server-rendered page, so the first check comes after the log shows the `$client` callbacks.
- First attempt asserted "reverse order of creation". The runtime does something else (see outcome). The order check became an `it.fails` that compares server-rendered with browser-rendered order.
- `#await`/`#loading` bodies and context entries are not driven. See outcome, Gotchas.
