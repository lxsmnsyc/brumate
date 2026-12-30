---
type: concept
---

# Navigation

Links are plain `<a>` elements, so every page works with scripts turned off. Once the loader runs, it loads pages of your site itself, without a full page load, and keeps the parts of the page that stay the same.

## What happens on a click

When a link leads to another page of the same site:

1. The loader fetches the new page from the server.
2. The new page replaces the current one as soon as its first part arrives. Content that streams in later, such as `#loading` bodies, follows when it is ready.
3. The head is updated, with the new title, `#head` content and styles.
4. The address bar and the history change, as for a normal link.

The back and forward buttons load pages the same way.

## The attributes of `<html>`

A navigation changes only the attributes of `<html>` that the pages sent, such as `lang`. It sets the values of the new page, and removes those that the last page sent and the new page does not.

- An attribute that a script added in the browser stays, such as a `data-theme` that a script sets from a saved choice.
- When a script changed an attribute that a page sends, the value of the new page wins.
- The server adds a `b-html` attribute to `<html>` with the names of the attributes it sent, so the first navigation removes them too, and a script's attributes are told apart. Do not set or remove `b-html` yourself.

The code for this loads on the first navigation, so pages that never navigate do not load it. Client code that a page already loaded is not loaded again.

## Layouts keep their state

A link keeps the layouts that both pages share, with their markup and their state in the browser. Only the routes inside them are replaced.

```brm
<!-- src/routes/_layout.brm -->
<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props();
  // Stays open or closed while the reader moves between pages.
  let menuOpen = $signal(false);
</script>

<button onClick=(() => (menuOpen = !menuOpen))>Menu</button>
#if (menuOpen) {
  <nav><a href="/">Home</a> <a href="/posts">Posts</a></nav>
}
<main>{children}</main>
```

- A layout stays when it is the same file with the same params. A layout of `posts/[slug]` renders again when the slug changes. The root layout always stays.
- Inputs, scroll positions inside the layout, and its signals keep their values.
- New routes read the contexts that a kept layout provides.
- A layout that shows one slot several times, such as `{children}` in a `#for`, does not stay: a navigation replaces the whole page.
- A form post replaces the whole page, because what it changed can show anywhere on it.

This works on static hosts too, such as a site written by [prerendering](./deploying.md#prerendering).

## Prefetching

A page starts to load when the pointer rests on its link, or when the link gets focus from the keyboard. A click soon after uses that response, so the new page shows sooner.

Turn it off for a link that should not load early, such as a link that logs the user out:

```brm
<a href="/logout" data-prefetch="none">Log out</a>
```

## Links that the browser loads

The loader leaves a link to the browser, which loads a full page, when:

- The link goes to another site.
- The link has `target`, such as `target="_blank"`, or `download`.
- The link has `data-reload`, for a page that must load fresh.
- A key such as Ctrl, Shift or Cmd is held, or another mouse button is used, so the browser can open a new tab.
- The link only changes the hash of the current page. The browser scrolls to the target.

```brm
<a href="/export.csv" download>Export</a>
<a href="/dashboard" data-reload>Open the dashboard</a>
```

A response that is not a page, such as a file or JSON, opens in the browser as a normal link would. If the request fails, the browser loads the page itself.

To turn client navigation off for the whole site, set `navigate: false` in the plugin options.

## Scripts in the head

A script in the head runs when the page loads. A client navigation keeps the scripts that the next page has too, with the same HTML, and does not run them again. The nonce of the response is not part of that HTML. Add `data-rerun` to a script that must run after every navigation to a page that has it, such as one that reads state of the page:

```brm
#head {
  <script inline data-rerun>
    document.documentElement.dataset.visits = String(Number(localStorage.visits || 0) + 1);
  </script>
}
```

- `inline` marks code that is written in the file. The compiler does not read it, so `<`, `{` and `}` stay as written. It ends at `</script>`.
- It runs once per navigation, after the new body is in the page, so it reads the new body and the new URL. It is added at the end of the head.
- A page without the script removes it, as for any other head element.
- A script with `src` is requested again from the cache, and runs when it loads. Two such scripts run in no fixed order. A module script does not run again, because the browser keeps modules by URL.
- The first load of the site runs head scripts as the browser does, with or without the attribute.
- Scripts without the attribute keep their behavior.

## Scripts of other sites

A script of another site, such as analytics, a chat widget or the loader of a tag manager, is often the heaviest code of a page. `trigger` says when it loads, so it does not undo what resume saves:

```brm
#head {
  <script src="https://cdn.example.com/chat.js" trigger="idle"></script>
}

<script inline trigger="interaction">
  window.dataLayer = window.dataLayer || [];
</script>
```

| `trigger`     | The script loads                                                                     |
| ------------- | ------------------------------------------------------------------------------------ |
| `idle`        | when the browser is idle, as `requestIdleCallback` says                              |
| `visible`     | when the element after it comes into view. Not in `#head`, where no element follows. |
| `interaction` | at the first `pointerdown`, `keydown`, `touchstart` or `scroll`                      |
| `load`        | at once, when the page or the block that holds it is in place                        |

- `<script src="…">` loads a file. `<script inline>` holds code of the file, as written. A script with both, or a `src` script with code inside, is an error.
- Without `trigger`, a script in `#head` is a `<script>` element and runs as HTML does, also with JS off. Every other script, with a trigger or without, is written as `<template b-script="…">` (`load` when there is no trigger, so it also works in a block that the browser opens) and the loader makes the script. Without the loader, such a script does not run, so with JS off only the scripts of `#head` without a trigger run.
- `visible` watches the element after the script. When none follows it, or the browser has no `IntersectionObserver`, the script loads at once.
- A page runs a script once, by its resolved `src`, or by the text of an inline script. A second one in another block, or on another page after a client navigation, does nothing. A page that a navigation brings and that has a new script starts it at its trigger.
- Other attributes pass on as written: `async`, `defer`, `type="module"`, `integrity`, `crossorigin`, `referrerpolicy` and `data-*`. They can be expressions, as on any element. `trigger` is a plain string. `trigger` and `data-rerun` do not go together.
- The script gets the nonce of the page. Under `require-trusted-types-for 'script'`, the loader passes the `src` and the code through the `brumate` policy, so `trusted-types brumate` is enough.
- A script of another site is outside what brumate checks. Add `integrity` and `crossorigin` to a file that you can pin. See [Security](./reference-security.md).
- A build whose pages have no script in markup has none of the code for it.

## Navigating from code

`navigate(href, options)` from `brumate/routes` loads a page as a link does: the layouts that stay keep their state. It returns when the page shows.

```brm
<script>
  import { $signal } from 'brumate/signals';
  import { href, navigate } from 'brumate/routes';
  import { createIssue } from '../issues.server';

  let title = $signal('');

  async function save() {
    const issue = await createIssue(title);
    await navigate(href('/issues/[id]', { id: issue.id }));
  }
</script>
```

- `replace: true` replaces the current entry of the history instead of adding one, such as for a filter.
- `scroll: false` keeps the place on the page.
- A URL of another origin, or a site with `navigate: false`, loads the page in full.

## The route

`$route()` from `brumate/signals` gives the route of the page: `url`, `search`, which is `url.searchParams`, and the `params` of the route. `$route('/issues/[id]')` types the params from the route files, as `href` does.

```brm
<script>
  import { $route } from 'brumate/signals';
  import { navigate } from 'brumate/routes';

  const route = $route('/issues');
</script>

<input value=(route.search.get('q') ?? '') onInput=((event) => navigate(`?q=${event.currentTarget.value}`, { replace: true }))>
<p>Page {route.search.get('page') ?? '1'}</p>
```

- The server reads the request and the params of the route. The browser reads `location`, and the params from the page state. Both render the same value.
- When navigation changes the URL, code that reads the route updates, such as in a layout that stays.
- A change of the query string still asks the server for the page.

## State in the URL

A filter, a tab or a page of results belongs in the URL, so it survives a reload and can be shared. `$searchParam(name, options)` from `brumate/signals` gives a signal bound to one parameter of the query string.

```brm
<script>
  import { $bind, $searchParam } from 'brumate/signals';

  let query = $searchParam('q', { default: '' });
  let page = $searchParam('page', { default: 1, parse: Number });
</script>

<input type="search" value=$bind(query)>
<p>Page {page}</p>
<button onClick=(() => (page += 1))>Next</button>
```

- The server reads the URL of the request, so the first render shows the right state.
- A write in the browser changes the URL with `history.replaceState`, or with `history.pushState` for `{ history: 'push' }`, and asks the server nothing. The updates run in the browser, as for any signal.
- Back and forward write the signal from the URL. A change of another parameter, or of the path, loads the page as before.
- When the page loads, the URL is the source. A prerendered page has no query string in its file, so its signal takes the value of the URL once the code loads, the readers update, and the URL stays as written with no entry added to the history.
- Two writes in one handler make one change of the URL.
- `parse` converts the text of the parameter to a value, and `serialize` converts a value to text. Both default to the text. Without `default`, a parameter that is not in the URL gives `null`.
- A value equal to `default` leaves the parameter out of the URL.
- `{ server: true }` keeps the request: a write navigates, so the server renders the page with the new value. Use it for a parameter that the server needs, such as the page of results that a `#defer` body reads. The back button of such a parameter loads the page too.
- `$route().search` reads the parameters that `$searchParam` writes.
- Declare it with `let` at the top level of a script, and pass the name as a string. The options are an object literal.
- A page that uses `$searchParam` loads its code when the page loads, so the history can write the signal at once.

## While a page loads

`$navigation()` gives the navigation that loads: `{ pending, from, to }`, with `pending` false when none does. It is `{ pending: false }` on the server.

```brm
<script>
  import { $navigation } from 'brumate/signals';

  const navigation = $navigation();
</script>

<div class={ bar: true, active: navigation.pending }></div>
```

The loader also sets `data-navigating` on `<html>` while a page loads, so a progress bar can be CSS alone, with no client code in the page:

```css
html[data-navigating] .bar {
  opacity: 1;
}
```

## Accessibility

A full page load tells a screen reader that the page changed, and starts the keyboard focus at the top. Client navigation does the same:

- The loader writes the title of the new page into a live region of its own, which is visually hidden, so a screen reader reads it. A page whose title is the same for many URLs sets its own text with `<meta name="brumate-announce" content="…">`, such as in `#head`.
- The focus moves to the first `<h1>` of the routes that changed, or to `<main>`, with `tabindex="-1"` until it leaves, so the next Tab starts there. `navigate: { focus: false }` in the plugin turns it off.
- A navigation that changes only the query string, such as a filter, moves no focus and announces nothing, so typing in a search field goes on.
- The back and forward buttons move the focus too, and scroll as they do.

## Scroll and history

- A new page scrolls to the top, or to the element that the hash of the link names.
- The back and forward buttons restore the scroll position of the page.
- A form that comes back to the same page keeps the scroll position.
- A link to the page that is already shown loads it again, and does not add an entry to the history.

## Forms

A form that posts to a server function is sent with `fetch` once the loader runs. The page that the server answers with, or redirects to, replaces the current one in the same way as a link.

A server function that redirects to a page of the same site, from a handler or from the form of an `$action`, also loads that page with `fetch`. The new page replaces the whole current one and adds an entry to the history, as after a form post. A redirect to another site, or with client navigation turned off, loads the page in full.

Other forms, such as a search form that uses `GET`, are left to the browser. See [Forms and actions](./forms.md).

## View transitions

Set `transition` in the plugin options to change pages inside a view transition, where the browser supports them:

```ts
brumate({ navigate: { transition: true } });
```

By default the browser fades the old page into the new one. CSS changes the animation. Each transition has a type that tells how the page was reached:

| Type       | When                                             |
| ---------- | ------------------------------------------------ |
| `push`     | A click on a link.                               |
| `traverse` | The back and forward buttons.                    |
| `form`     | A form post, or a redirect of a server function. |

```css
/* The back and forward buttons slide the page instead of fading it. */
html:active-view-transition-type(traverse) {
  &::view-transition-old(root) {
    animation: slide-out 0.2s;
  }
  &::view-transition-new(root) {
    animation: slide-in 0.2s;
  }
}

/* The header stays in place while the page changes. */
header {
  view-transition-name: header;
}

@media (prefers-reduced-motion: reduce) {
  ::view-transition-group(*),
  ::view-transition-old(*),
  ::view-transition-new(*) {
    animation: none;
  }
}
```

In a browser without view transitions, the page changes at once. `:active-view-transition-type()` needs Chrome or Edge 125, Firefox 147 or Safari 18.2. Older browsers ignore its rules. See [Supported browsers](./browsers.md#limits).

### Marking elements

Two attributes mark an element for a transition, in a navigation with `transition: true` and in a handler wrapped in `transition()`:

- `viewTransition="card"` is a class of the element, which CSS matches as `::view-transition-group(.card)`. The core gives the element a name of its own, `card-<n>`. An element that a keyed `#for` moves keeps its name and slides, a new one fades in and a removed one fades out. The class needs Chrome or Edge 125, Firefox 144 or Safari 18.2, and older browsers ignore the rules that match it.
- `viewTransitionName=(expr)` is the name, to pair an element of one page with the element of the next one.

```brm
<img viewTransition="photo" viewTransitionName=(`photo-${photo.id}`) src={photo.src}>
```

With the same `viewTransitionName` on the list page and on the detail page, the picture moves from one to the other when a link navigates between them.

- Names exist only while a transition runs. The core sets `view-transition-name` and `view-transition-class` on the marked elements just before it, and removes them when the transition finishes, also when it is skipped or the update throws. The HTML has no `view-transition-*` style, so a marked element takes part only in a transition of brumate.
- Only elements in view are named, before and after the change. An element that comes from far off screen fades in, and one that leaves to far off screen fades out.
- Two elements of the page with one name make the browser skip the transition. The core names the first and leaves the second without one, and warns in development.
- A transition of a handler does not start with `prefers-reduced-motion`. A navigation does not check it, so switch the animation off in CSS as above.
- A name is a CSS identifier. The core escapes it, so an ID such as `5` or a name with a space works, and the same value pairs on both pages. `none`, `auto` and the keywords of CSS are not names: the element gets none, and development warns with the element.
- A prop that a wrapper passes on with `{...rest}` marks the element too: `<Card viewTransition="card" />` reaches the `<div {...rest}>` of `Card`. The file that writes the attribute turns the feature on for the app. A spread of data that no file writes as `viewTransition`, such as an object from a server, does not turn it on.
- The core sets the name as an inline style, so a `style=(…)` binding of the same element that updates during the transition can drop it. Give the name through `viewTransitionName` and keep the rest in the style.
- A transition that starts while another one runs shares the names of the elements that they both mark, and the end of the first leaves them for the second.
- A page that marks no element carries none of this code.

## Related

- [Routing](./routing.md): layouts, `href` and the route files that pages come from.
- [Page metadata](./page-metadata.md): how `#head` and `<title>` follow a navigation.
- [Forms and actions](./forms.md): form posts and redirects that load a page.
- [Async data](./async-data.md): `#loading` bodies that stream in after a navigation.
- [Security](./reference-security.md): nonces, Trusted Types and scripts of other sites.
