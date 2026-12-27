# Log: browser-111-gaps

- base b79fe21b, `pnpm e2e --chrome 111 --only transitions,website,tracker` with the e2e files of 85cc751b: `getSetCookie is not a function` and `Aborting transition` (header, item).
- Review of 28289e24: the containment check is in Chromium 111.0.5563.0 only. Compared `view_transition_style_tracker.cc` at tags 111.0.5563.0, .22 and .64: the message `must contain paint or layout` is in .0 only. All containment CSS and docs were removed.
- Forced colors: the ring of the focused item was a `Canvas` outline on a `Canvas` page. Checked with `forcedColors: 'active'` in current Chrome.
- Rebased on 9bd90dac (ui-keep-style-loop).
