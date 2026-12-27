---
type: concept
---

# Effects and browser code

A component renders on the server, so its script never runs in the browser. To run code in the browser, use a handler, `$effect`, `$client` or a `#client` block. Each one starts at a different time.

## `$effect`

`$effect(callback)` runs the callback in the browser when a value that it reads changes:

```brm live
<script>
  import { $effect, $signal } from 'brumate/signals';

  let open = $signal(false);
  let dialog = $signal<HTMLDialogElement>();

  $effect(() => {
    if (open) {
      dialog!.showModal();
    } else {
      dialog!.close();
    }
  });
</script>

<button onClick=(() => (open = true))>Open the dialog</button>
<dialog ref=$bind(dialog) onClose=(() => (open = false))>
  <p>The effect opened this dialog.</p>
  <button onClick=(() => (open = false))>Close</button>
</dialog>
```

The effect does work that markup cannot do: it calls `showModal()` and `close()` on the element. `onClose` keeps `open` in step when Escape closes the dialog.

- An effect never runs when the page loads. Its first run is after the first change of a value it reads. The server already rendered the page with the current values, so there is nothing to catch up on.
- It never runs on the server.
- When it reads a memo that has no value yet, such as one the server still streams, that run is skipped, and the effect runs again when the value arrives, also when it reaches the memo through a function that a parent passed. An effect that needs the value in its own run is `async` and waits with `await $resolve(memo)`, as [Async effects](#async-effects) shows. A read of the memo before the first `await` skips the run. A read after an `await` that finds no value fails, and the error goes to the nearest `#try`. If the load fails, the error goes to the nearest [`#try`](./control-flow.md#try-and-catch). The cleanup of the previous run has already run when a run is skipped. See [reads while a memo is pending](./async-data.md#reads-while-a-memo-is-pending).
- It can write signals. After a change, effects run after the page has updated, once each.
- In a hidden [`#offscreen`](./control-flow.md#offscreen) body, it does not run. Its cleanup runs when the body hides, and it runs again when the body shows.

For code that must run when the page loads, use [`$client`](#client).

### When you do not need an effect

An effect is for work outside the page's state: an element method, a cookie, `document.title`, a timer or a library. An effect that only writes signals from other signals should be a memo or a handler:

- A value computed from other values is a `$memo`. It is up to date as soon as the values it reads change.
- A value that changes because of an event is written in the handler of that event.

This effect copies `count` into `message`:

```brm
<script>
  import { $effect, $signal } from 'brumate/signals';

  let count = $signal(0);
  let message = $signal('Clicked 0 times');

  $effect(() => {
    message = `Clicked ${count} times`;
  });
</script>

<button onClick=(() => count++)>Add</button>
<p>{message}</p>
```

The effect writes `message` after the page has updated for `count`, so one click updates the page twice. A memo computes in the same update as `count`:

```brm live
<script>
  import { $memo, $signal } from 'brumate/signals';

  let count = $signal(0);
  const message = $memo(`Clicked ${count} times`);
</script>

<button onClick=(() => count++)>Add</button>
<p>{message}</p>
```

The compiler warns about this form with `BRM209`: an effect that only assigns signals that nothing else writes. The message names the signal, and gives the memo when the effect has one assignment and no `if`. The warning stays quiet when the body calls a function, awaits, returns a cleanup, or when a handler, a `$client` callback, another effect or a `$bind` also writes the signal, since that signal is state.

### Cleanup

The callback can return a function. It runs before the next run of the effect, and when the component is removed from the page:

```brm live
<script>
  import { $effect, $signal, $untrack } from 'brumate/signals';

  let running = $signal(false);
  let seconds = $signal(0);

  $effect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(() => {
      $untrack(seconds++);
    }, 1000);
    return () => clearInterval(timer);
  });
</script>

<button onClick=(() => (running = !running))>{running ? 'Stop' : 'Start'}</button>
<p>{seconds} seconds</p>
```

Stopping writes `running`, so the effect runs again. Its cleanup clears the timer of the last run first.

A value that only the cleanup reads is not a dependency. The effect does not run again when it changes, and the cleanup reads its latest value when it runs.

### Async effects

The callback of `$effect` and `$client` can be `async`. The setup that has to wait before it can return its cleanup needs no flag for a run that went stale:

```ts
$effect(async () => {
  const connection = await connect(room);
  return async () => await connection.close();
});
```

The compiler calls `asyncEffect` for an `async` callback, so a page without one ships no code for it. Five rules hold:

1. A run that goes stale while it is pending, because the effect runs again or its scope goes, cleans up as soon as it settles.
2. One run at a time. The next run starts after the run before it and its cleanup have settled. Changes that come meanwhile make one run, which reads the values of that moment. So `connection` above is closed before the next `connect`.
3. A scope that goes does not wait for a pending run. A closed `#if`, a hidden [`#offscreen`](./control-flow.md#offscreen) body or a page that navigation leaves calls the cleanup and goes on. When an `#offscreen` body shows again, its run waits for that cleanup, by rule 2.
4. A rejection of the run or of its cleanup goes to the nearest [`#try`](./control-flow.md#try-and-catch), as a throw of a sync effect does.
5. The cleanup is a function, an async function, or an object with `[Symbol.dispose]` or `[Symbol.asyncDispose]`, such as a `DisposableStack`. A sync effect takes the same forms. The ones that return a promise are what rule 2 waits for.

Reads after an `await` are dependencies, as before it. A write after an `await` is outside the pass of the effects, so it makes its own pass, as a write after an `await` in a handler does. A `$client` callback runs once, so rule 2 matters for it only when a hidden `#offscreen` body shows again.

The callback takes no parameters, so a stale run has no `AbortSignal`. It runs to its end, and its cleanup runs at once when it settles.

### Effects depend on the functions they call

An effect depends on every value that it reads. That includes values read in the functions that it calls, and in callbacks that it creates, such as the timer above. This is why the timer uses `$untrack(seconds++)`: without it, the effect would depend on `seconds` and restart the timer every second.

A function that writes a signal it also reads is the common mistake:

```brm
<script>
  import { $effect, $signal } from 'brumate/signals';

  let query = $signal('');
  let saves = $signal(0);

  function save() {
    // Reads and writes `saves`.
    saves++;
  }

  // Depends on `query`, and on `saves` through `save`.
  $effect(() => {
    void query;
    save();
  });
</script>
```

The effect depends on `saves`, so each save runs the effect again, without end. After 1000 runs in one change, the page stops the loop and sends the error [BRM187](./errors.md#brm187) to the nearest [`#try`](./control-flow.md#try-and-catch), so the tab does not hang. Call such functions inside `$untrack`, which reads without depending on anything inside:

```brm live
<script>
  import { $effect, $signal, $untrack } from 'brumate/signals';

  let query = $signal('');
  let saves = $signal(0);

  function save() {
    saves++;
  }

  $effect(() => {
    void query;
    $untrack(save());
  });
</script>

<label>
  Query
  <input value=query onInput=((event) => (query = event.currentTarget.value))>
</label>
<p>Saved {saves} times</p>
```

[`brumate inspect`](./inspect.md) shows what each effect depends on, as `reads signal query`.

## Values that stay across visits

A preference such as the theme, a dismissed banner or the width of a panel belongs in a cookie. The server reads it, so the first render has the right value, and an `$effect` writes it when the value changes:

```brm
<script>
  import { getEvent } from 'brumate/server';
  import { $effect, $signal } from 'brumate/signals';

  let theme = $signal(getEvent().getCookie('theme') ?? 'light');

  $effect(() => {
    document.cookie = `theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  });
</script>

<div class="page" data-theme=theme>
  <button onClick=(() => (theme = theme === 'dark' ? 'light' : 'dark'))>Theme</button>
</div>
```

- The page renders with the stored value, so nothing changes after it loads.
- The effect never runs on load. It runs on the first change.
- Encode a value that can hold `;`, `,` or spaces with `encodeURIComponent`, and decode it where you read it.
- A server function can set the cookie too, with `event.setCookie`, when the server should check the value. See [Cookies and sessions](./server-functions.md#cookies-and-sessions).

`localStorage` and `sessionStorage` work, but the server cannot read them. The page renders the default first, and the browser has to run code on load to read the stored value, so the page changes after it shows, and every page that does it loads code before anyone interacts. Keep them for values that the first render does not show.

## Element references

`ref=$bind(name)` on an element writes the element into the signal `name`, so browser code can use it:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let input = $signal<HTMLInputElement>();
</script>

<label>
  Email
  <input ref=$bind(input) type="email">
</label>
<button onClick=(() => input!.focus())>Focus the field</button>
```

- `ref` always takes `$bind`. A bare name, as in `ref=input`, is a compile error.
- The name must be a `$signal` declared in the same file, or a prop that the component destructures with `let` and types as `Bindable`. The prop forwards the element to the caller.
- A dynamic tag takes `ref` too, such as `<{as} ref=$bind(panel)>`. The signal gets the element that the tag renders. When the tag names a component, the component gets the binding as its `ref` prop, and writes the element if it forwards it.
- A component forwards `ref` by declaring it as a `Bindable` prop and writing `ref=$bind(ref)` on an element. See [Forwarding a ref](./components.md#forwarding-a-ref).
- On the server, the signal is `undefined`. Read it in handlers, effects and `$client` callbacks.
- An element that the browser creates later, such as a new item of a `#for`, writes the signal when it is created.

## `$client`

`$client(callback, trigger)` runs the callback in the browser once, when the trigger fires. It does not wait for a change:

```brm live
<script>
  import { $client, $signal } from 'brumate/signals';

  let width = $signal<number>();

  $client(() => {
    const measure = () => {
      width = window.innerWidth;
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });
</script>

<p>The window is {width ?? 'not measured yet'} pixels wide.</p>
```

| Trigger     | Runs when                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `'visible'` | The element that the callback reads through `ref` enters the viewport, or else the first element of the component. This is the default. |
| `'idle'`    | The browser is idle after the page loads.                                                                                               |
| `'load'`    | The page loads.                                                                                                                         |

- The callback can return a cleanup function. It runs when the component is removed from the page.
- `'load'` runs the callback as soon as the page loads, before anyone interacts with it. The compiler warns about it: prefer `'visible'` or `'idle'`.
- Use `$client` for browser APIs that the server does not have, such as `window`, `localStorage` or a chart library.
- With `'visible'`, a callback that reads an element of the same markup through `ref` waits for that element, so a chart low on the page renders when the chart comes into view. See [Behaviors of an element](#behaviors-of-an-element).

A `$client` callback is a handler for reads of a memo that has no value yet: the read is a compile error unless `$isPending` guards it or the code waits with `await $resolve(memo)`. See [reads while a memo is pending](./async-data.md#reads-while-a-memo-is-pending).

### A component that the browser renders

A component can enter the page after it loads, such as in an `#if` that opens or a new item of a `#for`. Its `$client` callback follows the same rules as one of the first render:

```brm live
<script>
  import { $signal } from 'brumate/signals';
  import Chart from './Chart.brm';

  let open = $signal(false);
</script>

<button onClick=(() => (open = !open))>{open ? 'Hide' : 'Show'} the chart</button>
#if (open) {
  <Chart />
}
```

```brm live Chart.brm
<script>
  import { $client, $signal } from 'brumate/signals';

  let drawn = $signal('Drawing');

  $client(() => {
    drawn = `Drawn next to ${document.querySelectorAll('.chart').length} chart`;
    return () => console.log('The chart left the page');
  }, 'idle');
</script>

<p class="chart">{drawn}</p>
```

- The callback runs after the markup of the component is in the page, so it can read the elements of that markup. It does not run before the browser has rendered it.
- The trigger counts from that moment. `'idle'` waits for the browser to be idle, and `'visible'` waits for the element to enter the viewport.
- Each component that opens runs its callback once. Components that open together run their callbacks in the order of the markup.
- When the `#if` closes, the cleanup of a component runs after the cleanups of the components and blocks inside it. Siblings run in the order of the markup, also after the rows of a `#for` moved. The content of a [`#portal`](./control-flow.md#portal) counts where the block is written, not where it shows. The rows that a windowed `#for` keeps out of view count in their places in the list. When the `#if` opens again, the browser renders new components, and their callbacks run again.
- The callback of the parent runs once, when the page loads. An opening `#if` does not run it again.

## `#client` blocks

A `#client` block skips its body on the server. The browser renders it when the trigger fires, with the same triggers as `$client`:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let clicks = $signal(0);
</script>

<p>Rendered on the server.</p>
#client ('idle') {
  <p>Rendered in the browser, with a time zone of {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
  <button onClick=(() => clicks++)>Clicked {clicks} times</button>
}
```

Use it for markup that needs the browser, such as a map or a value from `localStorage`. The page shows nothing in its place until the block renders.

An `#else` body renders on the server in place of the body, until the body renders:

```brm live
#client ('idle') {
  <p>Your time zone is {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
} #else {
  <p>Finding your time zone…</p>
}
```

- The fallback can keep the space of the body, so the page does not move when the body renders.
- With `'visible'`, the block renders when the fallback comes into view.
- Without scripts, the fallback stays.

## Behaviors of an element

A behavior that belongs to an element, such as a click outside, a field that grows with its text, or a chart, is a plain function that takes the element and returns its cleanup. A component gives it the element with `ref` and runs it with `$client`:

```ts
// behaviors.ts
export function clickOutside(element: HTMLElement, onOutside: () => void): () => void {
  const listener = (event: PointerEvent) => {
    if (!element.contains(event.target as Node)) {
      onOutside();
    }
  };
  document.addEventListener('pointerdown', listener);
  return () => document.removeEventListener('pointerdown', listener);
}
```

```brm
<script>
  import { $client, $signal } from 'brumate/signals';
  import { autosize, clickOutside } from './behaviors.ts';

  let open = $signal(true);
  let menu = $signal<HTMLElement>();
  let field = $signal<HTMLTextAreaElement>();

  $client(() => clickOutside(menu!, () => (open = false)));
  $client(() => autosize(field!));
</script>

<div class="menu" ref=$bind(menu) hidden=(!open)>…</div>
<textarea ref=$bind(field)></textarea>
```

- Each `$client` is a client root of its own, so each behavior runs when its element comes into view.
- The cleanup runs when the component leaves the page.
- An element of each item of a `#for` gets its own behavior from a script in the body of the `#for`.
- The server renders the element, so a behavior only adds to it, and the element works as plain HTML without scripts.

## Which one to use

| You want to                                              | Use                             |
| -------------------------------------------------------- | ------------------------------- |
| Respond to something the user does                       | A handler, such as `onClick`    |
| Run code when a value changes                            | `$effect`                       |
| Run code when the page loads, or when it comes into view | `$client`                       |
| Render markup that needs the browser                     | `#client`                       |
| Reach an element from browser code                       | `ref=$bind(name)`               |
| Add a behavior to an element                             | `ref=$bind(name)` and `$client` |

Handlers are often enough. A value that a handler writes updates the page by itself, so an effect is only needed for work outside the page, such as saving to `localStorage` or talking to a library.

## Errors in the browser

Code that runs in the browser can throw: a handler, the promise that an async handler returns, an effect, or a `$client` callback. The error goes to the nearest `#try` around the scope that the code belongs to, which renders its `#catch` body with the error and `reset`:

```brm
#try {
  <button onClick=(async () => { await save(); })>Save</button>
} #catch (error, reset) {
  <p>{String(error)}</p>
  <button onClick=reset>Try again</button>
}
```

- Without a `#try` around it, the page gets a `brumate:error` event on `window`, with `error` and the `scope` of the code in `detail`, and the error is logged. An app can report it from there.
- `onError(error, info)` of the loader receives every error first, such as for a reporting service, also the error of a handler or an effect that a `#try` catches. The error of a memo reaches it only when no `#try` catches it, as on the server. `info.scope` is the ID of the scope of the code.
- A memo that throws, or whose promise rejects, holds the error as its value. Each read of it throws, so the error goes to the nearest `#try` around the code that read it: an insert, a binding, another memo, an effect or a handler. Code that does not read the memo runs as usual, also in the same write. When the memo computes again without a throw, it holds the value again. A memo that nothing reads keeps its error silently. A memo that computes again into a promise keeps its old error while the promise loads.
- On the server the same holds: a memo that throws fails where it is read, and the `#catch` body of a `#try` around the read renders. This holds wherever the memo is declared. An awaited memo, `const foo = await $memo(bar())`, throws where it is declared, since `await` reads it there.
- In production, a memo that fails on the server and holds its error in the browser carries the message of a `ServerError`, or "The page could not compute a value". The real error shows in development only, with its name, message and `cause`. A stack is never sent.
- A handler that throws stops there. An error of a memo or a binding that a write reaches does not stop the handler. It goes to the nearest `#try`.

## Related

- [State](./state.md): signals and memos that effects read.
- [Compile-time functions](./reference-signals.md#effect): `$effect` and `$client` in detail.
- [Blocks and markup](./reference-blocks.md): `#client`, `#try` and the other blocks.
- [Errors](./errors.md#brm187): the update loop error.
