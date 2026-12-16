---
type: reference
---

# Security checks

What brumate checks for you, and what stays your job: calls from other sites, errors, untrusted input in markup, and inline scripts.

## Calls from other sites

A server function call and a form post send the cookies of the user, so a page of another site must not be able to make them. brumate refuses them with status 403.

| Checked                                    | Not checked                       |
| ------------------------------------------ | --------------------------------- |
| Server function calls, at `/_brumate/<id>` | Endpoints, such as `api/todos.ts` |
| Form posts to a server function            | Middleware                        |
| Form posts to a page with `?__action=<id>` | Pages that answer `GET`           |

A request comes from another site when:

1. Its `Origin` header is `null`, or names a host other than the host of the request. The host of the request is read from its URL, and from the `Host` and `X-Forwarded-Host` headers, so a server behind a proxy matches its public name.
2. It has no `Origin`, and `Sec-Fetch-Site` is `cross-site` or `same-site`. Older browsers send only this header.

`same-site` counts as another site, because a page on another subdomain can be run by someone else.

A request with neither header does not come from a page in a browser, so it is allowed. The check runs before any middleware, so a refused call never reaches `src/middleware.ts`. Origins in the `origins` option of the plugin are always allowed:

```ts
brumate({ origins: ['https://app.example.com'] });
```

An endpoint that changes data checks itself with `isCrossSite`:

```ts
// src/routes/api/todos.ts
import { isCrossSite } from 'brumate/server';

export async function POST(request: Request): Promise<Response> {
  if (isCrossSite(request)) {
    return new Response('Forbidden', { status: 403 });
  }
  // …
}
```

## Rate limits

Server functions and endpoints answer anyone. `rateLimit` counts the calls of each key and refuses the ones over the limit with 429. A sign-in counts by the account that it guesses at, and an action of a signed-in user by the user. Otherwise it counts by the address of the client, which comes from the server, or from `X-Forwarded-For` when the server saw one of the proxies that the app names, never from a header alone. Without a key or an address, a limit throws in production rather than count every caller together. The count slides over two windows, so up to `2 * max - 1` calls pass in a span of one window, and never more than `max` in one aligned window. See [Rate limiting](./security.md#rate-limiting).

## Secrets

The server variables of `src/env.ts` never ship. The browser gets the file without them, and only components import it in code that the browser loads. The compiler reports code that runs in the browser reading one, or a value made from one that the page state would send. The server refuses to send a page whose state holds the value of one, from any code, such as a helper. See [Environment variables](./environment.md).

## Errors

- A `ServerError` sends its message and status to the browser. Write messages for the user.
- Any other error is logged on the server. The browser gets status 500 and the message "The server function failed", so server details stay on the server.
- Errors that are sent as values, such as in a memo, keep their name and message only. Stack traces are never sent.
- A route error renders `_error.brm` with the same rules.

## Untrusted arguments

The arguments of a server function and the fields of a form come from the browser. Their types are not checked when they arrive. A user can send any value that seroval reads. The fields of brumate's own values in the arguments, such as an element reference or a file index, are validated, and a bad one answers 400 with `The arguments of the call are malformed`. So does a plugin that the server does not have.

- Check them with `parse`, `safeParse` or `parseForm` from `brumate/server` and a [Standard Schema](https://standardschema.dev). See [Validating arguments](./server-functions.md#validating-arguments).
- `parse` answers with status 400 and the message of the first issue, cut at 300 characters. The issues stay on the server.
- Issues that `safeParse` and `parseForm` return keep only the message and the path, so fields that a library adds, such as the input, are not sent back.
- `parseForm` refuses names with a part named `__proto__`, `constructor` or `prototype`, so a form cannot change the prototype of an object. Its work grows with the size of the form only.
- The schema runs on the input, so its own checks decide how long it takes. Prefer limits on the length of strings and arrays.

## Regular expressions

Regular expressions are not read or written, in the page or in server function calls. A call that sends one fails with status 500. A pattern from a client could take the server a long time to match.

## Scripts of other sites

A `<script src="https://…">` of a `.brm` file runs code that brumate does not check, with the nonce of your page. It can read the page, its cookies that are not `HttpOnly`, and every form. Give such a script the `integrity` attribute of a file that does not change, and `crossorigin="anonymous"`, so the browser refuses a file that is not the one you reviewed. brumate adds neither, since it cannot know the hash. The loader refuses a `src` that is not http or https, but a URL from user data can still name any site, so `src` must not come from user data. A script with `trigger` loads after the page, which keeps it from holding the first paint, and it does not make the script safer. See [Scripts of other sites](./navigation.md#scripts-of-other-sites).

## Markup

- Inserted values and attribute values are escaped.
- `raw(html)` from `brumate/html` inserts HTML without escaping. Insert only HTML you trust, such as Markdown that you rendered from your own files.
- URLs in attributes are not checked. A link to a `javascript:` URL from user input runs code when it is clicked. Check the scheme of a URL from a user before it goes into `href` or `src`.
- The page state is code in inline scripts. seroval escapes every `<` in its strings, and U+2028 and U+2029, so a value cannot end the script or run as code. The server refuses a record that would end its script.

## Content Security Policy

A page runs two kinds of inline scripts:

- The state records, one or more per render.
- The scripts that swap in `#loading` bodies.

Give them a nonce with the `nonce` option of `render`, `renderToStream` or the `handle` of `virtual:brumate/routes`. Make a new nonce for each response:

```ts
const nonce = btoa(crypto.randomUUID());
const answer = await handle(request, { nonce });
answer?.headers.set(
  'content-security-policy',
  `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'none'`,
);
```

- `handle` sends the script tags of the client when you pass no `scripts`, and writes the nonce on each: the client entry in a build, the Vite client and the client entry in development. The inline scripts and the `<style>` and `<link>` elements of the render get it too.
- `'strict-dynamic'` lets the client entry load the modules that it imports, so the policy needs no `'self'`.
- An explicit `scripts`, `''` too, is written as given. Its tags need the nonce from you.
- `renderToStream` adds no script tags, so the tags in its `scripts` need the nonce from you.
- A prerendered file has no nonce. See [Content Security Policy for prerendered pages](./deploying.md#content-security-policy-for-prerendered-pages).
- Under Nitro, a prerendered page with `#defer` blocks is a shell that `handle` reads from the server assets. Its script tags get the nonce of the request. A `shell` that you pass to `handle` is sent as given.
- A page that the server keeps with [`cache`](./routing.md#caching-pages) gets the nonce of each request on every `nonce` attribute, and none when the request has none. A page that holds its nonce elsewhere, such as in a meta policy, in the text of a script or in a header, is rendered again for each request and is not kept.

A component that writes an inline script of its own with `raw()` gives it `getEvent().nonce`, which is the nonce of the render, or undefined without one.

A policy from a header stays for the whole visit, so the client router gives the state records and swap scripts of each later page the nonce of the page that the browser loaded. Each response can still make its own nonce.

A policy with hashes instead of a nonce does not work for the state records. Their code holds the values of the page, so each page has other hashes, and the records that stream later are not known when the headers are sent. Use a nonce, or `'unsafe-inline'`.

A prerendered page is the exception. Its scripts are known at build time, and the build writes their hashes. See [Content Security Policy for prerendered pages](./deploying.md#content-security-policy-for-prerendered-pages).

### Trusted Types

A policy with `require-trusted-types-for 'script'` refuses a string in `innerHTML` and in the text of a script. The core inserts the markup that it renders, such as a body that an `#if` opens, and copies the scripts of a `#defer` body or of a page that the client router loads, so it needs a Trusted Types policy. It makes one named `brumate`, once, when it first inserts markup, and only where the browser has Trusted Types. Allow it next to the nonce:

```text
script-src 'nonce-…' 'strict-dynamic'; require-trusted-types-for 'script'; trusted-types brumate
```

The policy passes markup and scripts as they are: the markup is what brumate's own render code made, with every value escaped, and the scripts came from the server with the page. HTML that an app inserts with `raw` goes through it too, so the app stays responsible for what it holds. Without `trusted-types brumate`, the core logs which directive is missing, and the inserts fail as the browser refuses them.
