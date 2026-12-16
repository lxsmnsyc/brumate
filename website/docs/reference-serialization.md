---
type: reference
---

# Serializable values

Values cross from the server to the browser in two ways: in the page, for the state that client code reads, and through server function calls. Both use [seroval](https://github.com/lxsmnsyc/seroval), with the web plugins of `seroval-plugins`, so they accept the same values.

- The page state is code in inline scripts, which the core runs when it starts. See [Page format](./page-format.md#state).
- Server function calls and their answers are seroval JSON. See [Server function protocol](./server-protocol.md).

## Sent

| Value                                              | Notes                                                                                              |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `string`, `number`, `boolean`, `null`, `undefined` | `NaN`, `Infinity` and `-0` are kept.                                                               |
| `bigint`                                           |                                                                                                    |
| Plain objects and arrays                           | Shared and cyclic references are kept. Objects with a `null` prototype are kept.                   |
| `Date`, `Map`, `Set`                               |                                                                                                    |
| `URL`, `URLSearchParams`, `Headers`                |                                                                                                    |
| `FormData`                                         | A field that holds a file is sent only in the arguments of a call.                                 |
| `Request`, `Response`                              | With their body. A call reads the body first. The page state and answers stream it.                |
| `ReadableStream`                                   | Each chunk streams as it is ready.                                                                 |
| `AbortSignal`                                      | Whether it aborted, and its reason.                                                                |
| `Event`, `CustomEvent`, `DOMException`             | The type and the options of an event, and the name and the message of an exception.                |
| `ImageData`                                        | Its pixels, width and height.                                                                      |
| Typed arrays, `ArrayBuffer`                        |                                                                                                    |
| `Error` and its subclasses                         | The class, the name and the message only. No stack trace, `cause`, own fields or `errors`.         |
| Promises                                           | Sent as pending, and settled when the value is ready.                                              |
| Elements in `ref` signals                          | As a reference to the element that the server rendered.                                            |
| Client functions                                   | Event handlers, functions passed as props, and server function stubs, as references to their code. |
| Components                                         | As a reference to the component, for a dynamic tag such as `<{tag}>`.                              |
| `children`                                         | As the HTML that the server rendered, or a reference to the code that renders them.                |
| Calls of a `#template`                             | As a reference to the template, with its arguments. The browser renders the call at each insert.   |

### Errors

An error is a copy that has the class, the name and the message. The same rule holds for the page state, the records of a `#loading` body and a server function answer. A subclass of `Error` arrives as the built-in class that it extends, with its own name. An `AggregateError` arrives as an `Error` named `AggregateError`. The `cause`, the `errors` and the other fields of an error are not sent, because they can hold a connection string or a token.

In development, the error of a memo that fails on the server, the error of a `#catch` and the reason of a rejected promise prop go whole, with the `cause`, the fields and the `errors`, for debugging and the dev dock. Production sends a safe error, with the message of a `ServerError` or a generic message. Values that stay on the server, such as cached results, keep their errors whole.

### Raw HTML that the page printed

The page state does not hold raw HTML twice. When the page printed a `raw()` value of 256 characters or more, the state names the place in the page instead, and the browser reads the HTML back from there while the page parses.

- The server prints the value between `<!--d…-->` and `<!--/d-->` comments, and the page record writes `$b.d("…")` in place of the HTML. The browser removes the comments as it reads them.
- Only the page state does this. A `#loading` or `#defer` body, a promise that settles later and a server function answer send the HTML.
- The value prints between the comments only where the parser keeps it in place: inside a `<div>`, `<article>`, `<section>`, `<main>`, `<aside>`, `<nav>` or another element that holds any content. No `<a>`, `<form>`, `<p>`, table, list item or `<svg>` can be above it.
- Raw HTML in an `<a>`, a `<p>`, a `<span>`, a `<button>`, a list item, a table, a `<select>`, a `<template>`, a `#head` body or a `#template` stays in the state.
- Raw HTML that the parser would change stays in the state too: an element that does not close, a `<pre>` or `<textarea>` that starts with a line break, an `<html>` or `<body>` tag, a `<script>`, or a declarative shadow root.
- A render in order, which crawlers get, keeps every value in the state.
- The comments come from the route, so a static build gives the same pages each time.
- In development, a value that the browser cannot read back throws an error that names the component.

## Only through server functions

| Value           | Direction              | Notes                                                                                           |
| --------------- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| `File`, `Blob`  | Arguments              | As parts of multipart form data, anywhere in the arguments, such as in a `Map` or a `FormData`. |
| Async iterables | Answers                | Each value streams as it is ready. In the page, a memo of a stream holds its first value.       |
| `FormData`      | Arguments, from a form | A form that posts to a server function sends its `FormData`.                                    |

## Not sent

| Value                                       | Instead                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Regular expressions                         | Send the source and the flags, and make the `RegExp` on the other side. A pattern from a client could take the server a long time to match. |
| Other functions                             | Keep them out of signals and memos. Call them where they are defined.                                                                       |
| Instances of classes                        | Send their data as a plain object, or add a plugin for the class in the [serial entry](#the-serial-entry).                                  |
| `File` and `Blob` in answers or in the page | Send a URL to the file instead.                                                                                                             |

## The serial entry

`src/serial.ts` changes what brumate sends. It exports `plugins` for classes of the app, and the options of the serializer that it changes. The server and the browser both load it:

```ts
// src/serial.ts
import { definePlugin } from 'brumate/serial';
import { Money } from './money';

export const plugins = [
  definePlugin({
    tag: 'app/money',
    test: (value) => value instanceof Money,
    toData: (money: Money) => [money.amount, money.currency],
    fromData: ([amount, currency]) => new Money(amount, currency),
  }),
];

declare module 'brumate/serial' {
  interface SendableValues {
    money: Money;
  }
}
```

- `toData` turns a value into data that brumate sends, and `fromData` makes the value again, in the browser or on the server. The page state writes it as `$b.u('app/money', data)`.
- The same plugins write the arguments and answers of server function calls, and the results of [`cached`](./server-functions.md#results-that-requests-share).
- The browser loads the entry with the core, before it reads the page state. A page that never runs code does not load it.
- The compiler lets a signal hold a class that the entry tests with `instanceof`, such as `$signal(new Money(5, 'EUR'))`.
- Add each class to `SendableValues`, so the type checker accepts it in a signal or a memo.
- `export const depthLimit = 100` limits how deep a value can be. `export const disabledFeatures`, the `Feature` flags of seroval, replaces the features that are off. Turning on `RegExp` or `ErrorPrototypeStack`, which brumate turns off, warns.
- The `serial` option of the plugin names another file, and `false` uses none.

## When a value fails

- The type checker reports a signal or memo whose type cannot be sent, at its declaration. See [TypeScript](./typescript.md#what-is-checked).
- A server function that reads a value of the component, other than imports, the module script and other server functions, is a compile error. Pass the value as an argument.
- The compiler reports a value made with `new` that client code reads, when its class cannot be sent.
- Any other value in the page that cannot be sent fails the render with an error that names the value and its component. A value in a server function call that cannot be sent fails the call.

Only values that client code reads are sent. A value that only the server reads can be anything. See [What runs where](./what-runs-where.md).

## Related

- [Page format](./page-format.md#state): how the page state holds these values.
- [Server function protocol](./server-protocol.md): how calls send and read them.
- [Server functions](./server-functions.md): what a call can take and return.
- [What runs where](./what-runs-where.md): which values client code reads.
