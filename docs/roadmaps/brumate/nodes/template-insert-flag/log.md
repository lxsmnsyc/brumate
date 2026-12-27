# Log: template-insert-flag

- Reproduced on `53307f02`, production build in Chrome: `#if` with `{row()}`, closed and opened again, shows `[object Object]`. All 11 first cases of `test/feature-flags-templates.test.ts` fail there.
- Builds of the tags: 0.6.2, 0.7.0, 0.8.1 and 0.9.1 show `<b>x</b>`. 0.10.0 and 0.10.1 show `[object Object]`.
- Compared each `test/render` fixture with all flags and with its own flags, with a temporary script (not committed, about 15 minutes for 689 fixtures). 14 fixtures differ through one flag, `rootWait`. The other differences come from timing.
- The second gap (`dynamic`) came from hand written fixtures: a component that awaits a promise.
