# Outcome: ui-overlays-open-together

## Built

- `queueOpen(open)` in `packages/ui/src/overlay.ts` runs an open at once, as after a press. While another open has not taken the page, it queues this one behind it with `queueLoad`, the queue of page load. `ModalOverlay.brm` and `Popover.brm` open through it from their effect.
- The rule of the queue, for presses and page load: a turn ends when the overlay has made the page inert, at its first frame, before its enter transition. An open gets `taken(focusEarly)` for this. When another waits, `taken` runs `focusEarly`, so the next one gives focus back to this one. When focus does not land inside the overlay, the turn lasts until its `show` has finished, as page load did on the base.
- A queued open does not run when its overlay closed, or left the page, before its turn.
- A closed overlay takes no turn from its client callback, unless an `#offscreen` show has to open it.
- `packages/ui/test/fixtures/overlay-together.brm` and tests in `overlay-queue.test.ts`: two modals, and a modal with a popover, opened by one handler; the first closed before the second opens; the same pairs with an enter transition that is held, by one handler and on load; a later press and a press inside a modal while a transition never settles.
- A patch changeset for `@brumate/ui`.

## Cause

- Both overlays started `show` in one flush and waited for the same frame. Each then made every sibling of its layer inert, which includes the layer of the other.

## Proof

- base: 26a69c82 sources with the branch tests, `npx vitest run test/overlay-queue.test.ts` in packages/ui: 8 failed, 7 passed.
- The first version of this branch (a turn lasted the whole `show` on page load and behind a queued open): 6 failed, 9 passed.
- branch: 15 passed.
- Chrome, production build of a temporary app with the fixture and a 1.5 s opacity enter, served by `serveBuild` of `e2e/lib.mjs`, on fd6ff19a:
  - A popover pressed (programmatic click) inside the modal 150 ms after it appears: in the page after 1 to 2 ms, three runs each, on base and branch. The review measured about 1380 ms for the first version.
  - base, two opened by one handler: both `inert`, focus on `<body>`, Escape closes neither.
  - branch: at 300 ms the second has focus, Escape closes it and focus goes to the first, which still enters; the next Escape after it entered closes it, and nothing stays `inert`. Same for a modal with a popover.
- A closed style with `visibility: hidden`, Chrome, two that open on load and from one handler, on f728c0ac sources:
  - first fix after review: after the second closes, focus is on `<body>` and Escape does not close the first.
  - base: works on load; from one handler both stay `inert`.
  - branch: both work. Four happy-dom tests with a stubbed `focus` cover it (4 failed before this change).
  - Two overlays with nothing focusable stack and close on a press outside on the branch. On the base both stay `inert`.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- A single overlay, also one with closed overlays inside it, opens and takes focus as before. An overlay that a press opens after the first frame of another opens at once.
- An overlay that opens with another, or is open on load behind one, waits for one frame of that one, not for its transition, when that one can take focus at that frame. An overlay that cannot, such as one styled `visibility: hidden` while it has `data-closed`, or one with nothing focusable, holds the next one until it has entered. A transition that never ends then blocks the queue, as page load did on the base.
- Page load uses the same rule. It waited for the whole `show` so that the next one could give focus back, which the early focus does when it lands.
- A queued open still waits for a frame. In a hidden tab no frame runs, as before.
- The runtime runs the effects of deeper scopes first. When the two overlays are at different depths, the deeper one opens first and the other is on top. At one depth, the one written first opens first.
- Found, not changed: a `ModalOverlay` that is opened and closed in one task stays on screen. It was also reproduced with two real presses 200 ms apart on slow chunks, and after a full open and close cycle. The node `open-close-one-task` has it.
- Found, not changed: an overlay with nothing focusable, such as a `ModalOverlay` with no `Modal`, does not close on Escape while focus is on `<body>`.

## Proposed learnings

- An overlay that starts an open while another has not made the page inert must queue behind it | each makes the layer of the other inert | packages/ui | yes
- A queue of opens waits for the page to be inert, never for a transition | a transition can be slow or never end | packages/ui | yes

## Verification

- `npx vitest run --maxWorkers=2` in packages/ui: 88 files, 938 passed, 1 expected fail.
- `pnpm typecheck`, `pnpm check:browsers`, `npx oxlint`, `npx oxfmt --check`: pass.
- `pnpm e2e --only ui`: 62 passed.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium. The review found that the first version delayed a press inside a modal that was entering. The queue now sits on the open path of every modal and popover.
