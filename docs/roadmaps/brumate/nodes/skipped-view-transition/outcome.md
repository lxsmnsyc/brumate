# Outcome: skipped-view-transition

## Built

- `begin` in `runtime/view-transitions.ts` catches the rejection of `ready`, with and without the `viewTransitions` flag. The callers still get an error of the update from `updateCallbackDone`.
- The theme switch of the website catches it too.

## Proof

- The new test in `test/view-transitions/runtime.test.ts` fails without the catch.
- Chrome, website build: each of 40 transitions was skipped by a newer one, with no page error. A control with one more use of `ready` and no catch had page errors in 10 of 10 runs.

## Gotchas

- `ready` rejects only when the skip comes before the transition is ready, which is about a frame after its start. A navigation that starts later cuts the animation and rejects nothing.

## Size

- Estimated S, actual S. Risk low.
