# Log: browser-form-submitter

- 2026-12-26, base 9dff5007. `examples/nitro/src/routes/choose.brm` in Chromium 111.0.5563.0 (`pnpm e2e --only nitro --chrome 111`): after a click on "delete", the `$action` form shows `result: no button` and the form that the loader posts shows `page: no button`.
- The loader has the same use as `rpc.ts` (`loader.ts`, the `submit` listener). Both read forms with `runtime/read-form.ts` now.
- Chrome sends `Submit` for a submit input with a name and no value, though `input.value` is empty. Found by the comparison in the current Chrome.
- A guard that a minifier keeps: the probe rule of the check. The built chunk is `try{new FormData(document.createElement(`form`),e)}catch{return new FormData(e,t)}`.
