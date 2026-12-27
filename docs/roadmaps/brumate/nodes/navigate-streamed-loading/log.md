# Log: navigate-streamed-loading

- 2026-12-27: reproduced in Chrome with a copy of the probe app at 5f8dea85. A direct load shows the body. A navigation keeps the fallback and logs `The page stopped loading before this part arrived`.
- The probe's root layout has no `<html>`. With `<html>` added, the navigation shows the body.
- `origin/main` (899cc65e, 0.10.1) fails the same way.
- Cause: `HTML_END` in `runtime/navigate.ts` only matches `</html>`.
