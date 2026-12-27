# Log: open-close-one-task

- Reproduced on 9c311771 with ModalOverlay (`isOpen=$bind`, two `click()` in one task), then with no ui part: `#portal` inside `#if`. A plain `#if`, and one with `ref=$bind`, close correctly.
- Cause: the `load` callback that fills a `#portal` runs after its block closed. Guard added in `portalTo`.
- Browser check: delaying every script also delays the entry, so the presses are lost and the base passes. Delay every script but `client-*.js`.
