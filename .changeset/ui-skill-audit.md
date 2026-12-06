---
'@brumate/ui': patch
---

The brumate-ui skill matches the parts:

- The state table lists `ColorScheme`, and the reset lists name each color part.
- A refused edit of a `TextField` or `SearchField` shows the kept text, as the other fields do. Only a request that decides later leaves the typed text until it settles.
- A component in `as` gets the live attributes of its part, and a `#template` that names it only in `as=` imports it. The one gap left is a `ToastRegion` with a component in `as`.
- `Alert`, `ColorScheme` and `PopoverGroup` are in the list of parts that take `as`.
- A `Slider` takes no `Text` or `FieldError`, and a `TokenField` takes no `FieldError`.
- `data-open` is also on a `DateRangePicker` and on a `MenuItem` with an open submenu. A `Modal` takes `transition`.
- `onAction` of a `MenuItem` gets no key.
- What a `ColorSlider` and a `ColorWheel` hold, and the radii that a `ColorWheel` needs.
