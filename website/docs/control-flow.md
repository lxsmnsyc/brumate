---
type: concept
---

# Control flow

Blocks start with `#`, such as `#if` and `#for`, and wrap their body in braces. A block's code ships to the browser only if what it depends on can change there. Otherwise the block is HTML only.

## `#if`

`#if (condition)` renders its body when the condition is true. `#else if` and `#else` follow it:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let temperature = $signal(18);
</script>

<label>
  Temperature
  <input type="range" min="-10" max="40" value=temperature onInput=((event) => (temperature = Number(event.currentTarget.value)))>
</label>
#if (temperature < 5) {
  <p>{temperature}°: bring a coat.</p>
} #else if (temperature < 22) {
  <p>{temperature}°: a sweater will do.</p>
} #else {
  <p>{temperature}°: t-shirt weather.</p>
}
```

## `#for`

`#for (item of list)` renders its body for each item. `#else` renders when the list is empty:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let people = $signal([
    { id: 1, name: 'Ada' },
    { id: 2, name: 'Grace' },
    { id: 3, name: 'Edsger' },
  ]);

  function remove(id: number) {
    people = people.filter((person) => person.id !== id);
  }
</script>

<ol>
  #for (person, index of people by person.id) {
    <li>
      {index + 1}. {person.name}
      <button onClick=(() => remove(person.id))>Remove {person.name}</button>
    </li>
  } #else {
    <li>Everyone left.</li>
  }
</ol>
```

- `person, index` names the item and its position. The index is optional.
- `by person.id` is the key. When the list changes, items with the same key keep their elements, and only items that changed update.
- `by index` keys items by their position. Without `by`, each item is its own key, which suits lists of strings and numbers.
- The item can be destructured: `#for ({ id, name } of people by id)`.

Pick a key that stays the same for an item, such as an ID from a database. A key that changes renders the item again. A key that repeats gets one row for each occurrence, and an update matches the old rows of that key to the new ones in order.

### Windowed lists

A long list can render only the items in view. `window(height)` after the header gives the height of an item in pixels, and the browser renders the items that come into view as the user scrolls:

```brm
<div style="height: 400px; overflow: auto">
  <table>
    <tbody>
      #for (row of rows by row.id) window(32) {
        <tr><td>{row.name}</td></tr>
      }
    </tbody>
  </table>
</div>
```

- The server renders the first items, 20 by default, or the count of `window(height, count)`. A spacer before the items and one after give the list the height of all of them, so the page has its height before its code loads.
- The browser renders the items in view, a few more on each side, as the element that scrolls the list, or the page, scrolls. It measures the items that render, and uses their height for the rest.
- An item that leaves the view keeps its scope and its nodes while it is in the list, so its state stays. It catches up with the updates that it missed when it comes back.
- The spacers are rows in a table and items in a list. In the children of a component, they take their tag from the element where the component inserts the children.
- Keys move between the items that are rendered. Focus that moves to the edge scrolls, and the window renders more.

## A script in a block

A block body can start with a `<script>`. It runs for each instance of the body, such as for each item of a `#for`, and can declare signals and functions of its own:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  const questions = [
    { id: 1, title: 'What runs in the browser?', answer: 'Only the code that events reach.' },
    { id: 2, title: 'What does the server send?', answer: 'HTML with the state in it.' },
  ];
</script>

#for (question of questions by question.id) {
  <script>
    let open = $signal(false);
  </script>
  <button onClick=(() => (open = !open)) aria-expanded=open>{question.title}</button>
  #if (open) {
    <p>{question.answer}</p>
  }
}
```

Each question has its own `open`. The script can read the item and the values of the component.

## A style in a block

A `<style>` styles its block: the elements of the body that holds it, and of the bodies inside it. It reaches nothing outside the block. The `<style>` at the top level of the file follows the same rule, since the file is the outermost block. The `${}` in it reads what the block reads: the item, the signals of the block script, and the values of the component. When one of them changes, only the instance that reads it changes.

```brm live
<script>
  import { $signal } from 'brumate/signals';

  const tags = [
    { id: 1, name: 'server', color: 'tomato' },
    { id: 2, name: 'browser', color: 'royalblue' },
    { id: 3, name: 'edge', color: 'seagreen' },
  ];
</script>

#for (tag of tags by tag.id) {
  <script>
    let picked = $signal(false);
  </script>
  <button class="tag" onClick=(() => (picked = !picked)) aria-pressed=picked>{tag.name}</button>
  <style>
    .tag {
      border: 2px solid ${tag.color};
      background: ${picked ? tag.color : 'transparent'};
      color: ${picked ? 'white' : 'inherit'};
    }
  </style>
}
```

- The rules of a block style match only the elements of the block. A block next to it, and the rest of the component, are not matched.
- The `<style>` at the top level of the file is the style of the outermost block, so it matches the elements of every block. When both match an element, both apply, and the rule of the inner block comes last.
- The values of `${}` are custom properties on the top-level elements of each instance of the block. A row that moves in a keyed `#for` keeps its values, and a row that the browser adds or an `#if` that opens gets its own.
- Elements that the block writes as children of a component keep the attributes of the block. The `{children}` that the block inserts were written by the parent, so the style of the block does not reach them.
- A `#template` is a block of its own. Its style does not reach the block that calls it, and the style of that block does not reach it.
- A block style works as the `<style>` of the file does. The file is the outermost block, and its `<style>` is the style of that block. `<style global>` and `:global(…)` work in any block: their rules join the sheet unscoped, and `@keyframes` names stay global. A `<style>` in a `#reveal` is an error, because `#reveal` has no body of its own.

See [Styles](./styles.md#a-style-in-a-block) for how the values reach the page.

## `#repeat`

`#repeat (index of count)` renders its body `count` times, with `index` from 0. `#else` renders when the count is 0:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let rating = $signal(3);
</script>

<p>
  #repeat (star of 5) {
    <button onClick=(() => (rating = star + 1)) aria-label=(`Rate ${star + 1}`)>{star < rating ? '★' : '☆'}</button>
  }
</p>
<p>{rating} of 5</p>
```

## `#switch`

`#switch` renders the first `#case` whose condition is true, or `#default`:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let tab = $signal<'profile' | 'settings' | 'help'>('profile');
</script>

<nav>
  <button onClick=(() => (tab = 'profile'))>Profile</button>
  <button onClick=(() => (tab = 'settings'))>Settings</button>
  <button onClick=(() => (tab = 'help'))>Help</button>
</nav>
#switch {
  #case (tab === 'profile') {
    <p>Your name and photo.</p>
  }
  #case (tab === 'settings') {
    <p>Notifications and privacy.</p>
  }
  #default {
    <p>Questions and answers.</p>
  }
}
```

## `#key`

`#key (value)` renders its body again when the value changes. The state inside the body starts over, such as the signals of a block script or of a component:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let contact = $signal('Ada');
</script>

<button onClick=(() => (contact = contact === 'Ada' ? 'Grace' : 'Ada'))>Switch contact</button>
#key (contact) {
  <script>
    let note = $signal('');
  </script>
  <label>
    Note for {contact}
    <input value=note onInput=((event) => (note = event.currentTarget.value))>
  </label>
}
```

Type a note, then switch: the field empties, because the body renders again for the new contact.

## `#template`

`#template name(parameters)` declares a piece of markup that takes arguments. Call it in an expression:

```brm live
<script>
  const total = 42;
</script>

#template price(label: string, amount: number) {
  <p><strong>{label}:</strong> ${amount.toFixed(2)}</p>
}

{price('Subtotal', total)}
{price('Tax', total * 0.1)}
```

- A template can read the values of the component.
- The body of a template runs once for each place that shows its call, and not at all for a call that no place shows. A call kept in a value, such as a `const`, a memo, a signal or a prop, runs where the value is inserted, so a call shown twice gives two copies. The page state sends such a call, so the browser can insert it again, such as in a block that opens later.
- A handler can call a template, and a memo of a template call updates every place that shows it, also after the page resumes.
- Declare templates at the top level of the markup or at the start of a block body.
- A template can be passed as a prop, so a component renders your markup for its data. See [Components](./components.md#templates-as-props).

## `#try` and `#catch`

`#try` renders its body, and `#catch` renders instead if the body throws. `#catch (error, reset)` names the error and a function that renders the body again:

```brm live
<script module>
  let ready = false;

  export function connect(): void {
    ready = true;
  }

  export function status(): string {
    if (!ready) {
      throw new Error('Not connected');
    }
    return 'Connected';
  }
</script>

#try {
  <p>{status()}</p>
} #catch (error, reset) {
  <p>{String(error)}</p>
  <button onClick=(() => { connect(); reset(); })>Connect and try again</button>
}
```

- An error in a component inside the body is caught too.
- An error in the code of the body that runs in the browser is caught too. Both bodies ship when the body holds such code. See [Errors in the browser](./effects.md#errors-in-the-browser).
- The markup of a `#template` counts as part of the body where it is called. An error of its browser code goes to the nearest `#try` around the call, wherever the template is declared and wherever else it is called.
- A `#template` call that is kept in a value, such as `const row = item(1)` or a signal, a memo, a store, a module signal or a prop that holds it, renders where the value is inserted. An error of the template's markup goes to the `#try` around that insert, not to the one around the call. This holds on the server, after resume and in the browser, also when a later change makes the call throw, and for any expression of the insert that reads the value, such as `{row}`, `{box.row}` or `{row ? row : 0}`. A prop typed as strings, numbers or booleans only, a member or an element of a prop that the file types so (`{user.name}` with `{ user: { name: string } }`, `{items[0]}` with `string[]`), and a signal that starts as such a literal, cannot hold a call, so such a `#try` ships no code for it. A call that returns the value (`{wrap(item)}`) is not followed, and a signal that starts as a literal but is typed wider (`$signal<unknown>(0)`) counts as plain. An error in the arguments of the call, such as `item(load())`, is thrown where the call is written, so the `#try` around the call catches it, not the one around the insert.
- When the body throws on the server, nothing it rendered reaches the page: not its markup, the blocks inside it, or the state of its components. A component's stylesheet that only the body rendered is sent with the next copy of the component, such as one in `#catch`.
- `reset` runs in the browser. If the body throws again, `#catch` renders again.
- In development, `error` is the real error. In production, it is a plain `Error` with the message of a `ServerError`, or a generic message such as "The page could not render this part". The real error is logged on the server, and no stack is ever sent.
- An error in a streamed `#loading` body renders the nearest `#catch`, in the body, around the block or in a parent component. After a client navigation, a `#loading` body that never arrives because the stream ended fires `brumate:error` on `window`, and its fallback stays.

## `#portal`

`#portal` renders its body somewhere else in the page, such as a dialog at the end of the body. `#portal (target)` renders into an element or the element that a selector finds:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let open = $signal(false);
</script>

<section id="portal-demo-target"></section>
<button onClick=(() => (open = !open))>{open ? 'Hide' : 'Show'} the notice</button>
#if (open) {
  #portal ('#portal-demo-target') {
    <p>This paragraph renders inside the section above the button.</p>
  }
}
```

- Without a target, the body goes to the end of the page.
- With a target, the body renders into it when the page loads in the browser. When the target changes, the body moves.
- The content of a portal is removed with the block that contains it, such as the `#if` above.

## `#offscreen`

`#offscreen (visible)` shows its body while `visible` is true. When it turns false, the body is hidden but stays in the page, with its elements and its state:

```brm live
<script>
  import { $signal } from 'brumate/signals';

  let tab = $signal<'note' | 'reply'>('note');
</script>

<style>
  .panel {
    display: grid;
    gap: 4px;
  }
</style>

<nav>
  <button onClick=(() => (tab = 'note'))>Note</button>
  <button onClick=(() => (tab = 'reply'))>Reply</button>
</nav>
#offscreen (tab === 'note') {
  <script>
    let draft = $signal('');
  </script>
  <label class="panel note">
    Note
    <textarea onInput=((event) => (draft = event.currentTarget.value))></textarea>
  </label>
  <p class="count">{draft.length} characters</p>
}
#offscreen (tab === 'reply') {
  <label class="panel reply">
    Reply
    <textarea></textarea>
  </label>
}
```

Type a note, open the reply and come back: the note is still there.

- A body that is hidden when the page renders is not rendered. The browser renders it the first time it shows, and keeps it after.
- Each element at the top level of a hidden body gets an inline `display: none !important`, which a class such as `.panel` does not override. Text at the top level is emptied. The elements keep their own inline `display` for when the body shows.
- The markup still updates while it is hidden, so it is current when it shows.
- The [`$effect`](./effects.md#effect) and [`$client`](./effects.md#client) callbacks of the body run their cleanups when it hides, and do not run while it is hidden. When it shows, the ones that ran before, or whose values changed, run once with the current values.
- `<window>` and `<document>` listeners in the body do not run while it is hidden.
- The content of a `#portal` in the body hides with it.
- A nested `#offscreen` is hidden while any `#offscreen` around it is hidden.
- When the block itself is removed, such as by an `#if` around it, its body is removed as other blocks are.

Use it for tabs, steps of a form, or panels that the user switches between. Use `#if` when the body should start over each time it shows.

## `#client`

`#client` renders its body in the browser only. See [`#client` blocks](./effects.md#client-blocks).

## `#loading`

`#loading` shows a fallback while the values that its body reads load. See [`#loading`](./async-data.md#loading).

## `#defer`

`#defer` renders its body on the server later, in a request of its own. See [`#defer`](./async-data.md#defer).

## `#head`

`#head` renders its body into the `<head>` of the page. See [`#head`](./page-metadata.md#head).

## Related

- [Blocks and markup](./reference-blocks.md): every block in one table.
- [Markup](./markup.md): attributes, events and special elements.
- [Async data](./async-data.md): `#loading` and `#defer`.
- [State](./state.md): the values that blocks read.
