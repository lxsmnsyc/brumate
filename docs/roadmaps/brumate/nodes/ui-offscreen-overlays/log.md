# Log: ui-offscreen-overlays

- Base 7044532c, temporary logs in `overlay.ts` and `ModalOverlay.brm`, happy-dom, hide and show of `overlay-queue.brm`. On load: queued turn 1, show 1, `inert` from 1, focus 1, queued turn 2, show 2. On show: queued turn 1, show 1, effect of 2 calls show 2, `inert` from 1 over layer 2, focus 1, queued turn 2 finds `shown`, `inert` from 2 over layer 1, focus 2 fails.
- Base: the two new hide and show tests in `overlay-queue.test.ts` fail.
- Fix: a `queued` signal in `ModalOverlay.brm` and `Popover.brm`, set in `leavePage`. The effect does nothing until the queued turn clears it.
- Chrome 159 with a production build: base leaves both dialogs `inert` after show, the branch does not.
