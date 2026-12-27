# Log: ui-overlays-open-together

- Base 26a69c82 with the new tests, `npx vitest run test/overlay-queue.test.ts` in packages/ui: 4 failed, 5 passed.
- Cause: both overlays start `show` in one flush and wait for the same frame. Each then makes the layer of the other inert.
- Fix: `queueOpen` in overlay.ts.
- Review: a closed overlay inside a modal took a turn that lasted the enter transition. A turn now ends once the page is inert, and closed overlays take none.
- Second review: an overlay that is hidden until it enters took no early focus. Its turn now lasts until `show` ends.
