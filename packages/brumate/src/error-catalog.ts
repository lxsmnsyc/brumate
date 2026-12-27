/** One compile error of a `.brm` file. */
export interface ErrorEntry {
  /** The message the compiler reports, with `{name}` for the parts that vary. */
  message: string;
  /** What causes it, in one sentence. */
  cause: string;
  /** The form to write instead, as a short `brm` example. */
  fix: string;
  /** A code such as BRM012. It never changes and is never reused. */
  code?: string;
  /** The docs page that explains the code. */
  link?: string;
}

/**
 * Codes are stable. A new entry takes the next number that was never used,
 * wherever the entry sits in the catalog. Never change the code of an entry,
 * and never reuse a code. When an error is removed, delete its entry and
 * leave its number unused. test/error-codes.json pins each code to its
 * message, so a test fails when a code changes or is reused. Rewording a
 * message needs a hand edit of that file, for the same code. Add the code of
 * a new entry to it with `UPDATE_SKILL=1 npx vitest run test/check-command.test.ts`.
 */

/** The address of the docs site. Change it here when the site moves. */
export const DOCS_SITE = 'https://brumate-docs.pages.dev';

/** The page of the docs that explains every code, with one anchor for each. */
export const ERRORS_PAGE: string = `${DOCS_SITE}/docs/errors`;

/** The link to the explanation of a code. */
export function errorLink(code: string): string {
  return `${ERRORS_PAGE}#${code.toLowerCase()}`;
}

function entry(code: string, message: string, cause: string, fix: string): ErrorEntry {
  return { message, cause, fix, code, link: errorLink(code) };
}

/** Syntax errors of the parser, in the order of a file. */
const SYNTAX: ErrorEntry[] = [
  entry(
    'BRM001',
    'Unterminated comment',
    'A comment starts and never ends.',
    '<!-- A comment ends with -->\n<script>\n  /* and so does this one */\n</script>',
  ),
  entry(
    'BRM002',
    'Unterminated string',
    'A string in code starts and never ends.',
    "const name = 'Ada';",
  ),
  entry(
    'BRM003',
    'Unterminated template literal',
    'A template string starts and never ends.',
    'const label = `Hello ${name}`;',
  ),
  entry(
    'BRM004',
    'Unterminated regular expression',
    'A regular expression starts and never ends.',
    'const digits = /\\d+/;',
  ),
  entry(
    'BRM005',
    'Unexpected "{char}"',
    'Code has a bracket that closes nothing.',
    'const list = [1, 2];',
  ),
  entry(
    'BRM006',
    'Expected "{char}"',
    'Code opens a bracket and never closes it. The message names the closing one.',
    'const list = [1, 2];',
  ),
  entry(
    'BRM007',
    'Expected "}" to close the block',
    'A `#` block opens with `{` and the file ends before its `}`.',
    '#if (open) {\n  <p>Open</p>\n}',
  ),
  entry(
    'BRM008',
    'Unexpected end of file, expected a closing tag',
    'An element is never closed.',
    '<div>\n  <p>Text</p>\n</div>',
  ),
  entry('BRM009', 'Unexpected closing tag', 'A closing tag has no opening tag.', '<p>Text</p>'),
  entry(
    'BRM010',
    '<script> must be at the top level or at the start of a block',
    'A `<script>` is inside an element, or after other markup in a block.',
    '#for (item of items) {\n  <script>\n    let open = $signal(false);\n  </script>\n  <p>{item}</p>\n}',
  ),
  entry(
    'BRM011',
    '<style> must be at the top level of the file or of a block',
    'A `<style>` is inside an element.',
    '<style>\n  p {\n    color: red;\n  }\n</style>\n<p>Text</p>',
  ),
  entry(
    'BRM012',
    '#template must be at the top level or at the start of a block',
    'A `#template` is inside an element, or after other markup in a block.',
    '#template price(amount: number) {\n  <b>{amount}</b>\n}',
  ),
  entry(
    'BRM013',
    '#{branch} must follow its block',
    'A branch such as `#else` or `#catch` comes without the block that it belongs to.',
    '#if (open) {\n  <p>Open</p>\n} #else {\n  <p>Closed</p>\n}',
  ),
  entry('BRM014', 'Expected a tag name', 'A `<` starts a tag with no name.', '<p>1 &lt; 2</p>'),
  entry(
    'BRM015',
    '<{name}> must end with "/>"',
    '`<window>` and `<document>` take no children, so they close with `/>`.',
    '<window onKeyDown=(handler) />',
  ),
  entry('BRM016', 'Expected </{name}>', 'A closing tag is not complete.', '<p>Text</p>'),
  entry(
    'BRM017',
    'Unexpected end of file, expected ">"',
    'A tag starts and the file ends before its `>`.',
    '<input value=name>',
  ),
  entry(
    'BRM018',
    'Expected whitespace between attributes',
    'Two attributes touch each other.',
    '<input id=name type="text">',
  ),
  entry(
    'BRM019',
    'Only event handlers are allowed here',
    '`<window>` and `<document>` take event handlers and nothing else.',
    '<document onKeyDown=(handler) />',
  ),
  entry(
    'BRM020',
    'Expected a spread or a shorthand attribute',
    'A `{` in a tag holds something other than `...rest` or a name.',
    '<a {href} {...rest}>Open</a>',
  ),
  entry(
    'BRM021',
    'Expected an attribute name',
    'A tag has a character where an attribute name belongs.',
    '<input disabled>',
  ),
  entry(
    'BRM022',
    'Event modifiers in the attribute name were removed. Write {fix}',
    'A modifier follows the event name, as in `onSubmit:prevent=send`. Wrappers of `brumate/events` write modifiers now, and `:passive` is the default, since listeners are passive unless a handler prevents.',
    "import { prevent } from 'brumate/events';\n\n<form onSubmit=(prevent(send))></form>",
  ),
  entry(
    'BRM180',
    '"{name}" is not an event name. Write "{camel}"',
    'An event of more than one word is written in camel case. The lower-case form is an error.',
    '<input onKeyDown=(handle) onFocusOut=(handle) />',
  ),
  entry(
    'BRM201',
    '"{name}" cannot be a handler. {fix}',
    "The event has capitals in its name, or the browser fires another name for it, and a handler name is lower-cased to the event. `onDOMContentLoaded` would listen to `domcontentloaded`, which the browser never fires, and page code loads after the HTML, mostly after `DOMContentLoaded`. Use the event that the message names, or `$client(fn, 'load')` to run code at load.",
    "<script>\n  $client(() => {\n    start();\n  }, 'load');\n</script>",
  ),
  entry(
    'BRM186',
    '"{name}" in the #loading header is not a memo that markup in the body reads. Name a $memo of the component or of a block script around the block',
    'The header of `#loading (…)` names something other than a memo, or a memo that no markup in the body reads, so its loads would not show the fallback for that body.',
    'const posts = $memo(loadPosts(id));\n#loading (posts) {\n  <p>{posts.length} posts</p>\n} #else {\n  <p>Loading</p>\n}',
  ),
  entry(
    'BRM182',
    'The handler reads "{name}", a memo that can lack a value. Wait for it with await $resolve({name}), or check $isPending({name}) first',
    'A handler, a handler prop or a `$client` callback reads an async memo that may still be loading, with no `$isPending` check or `await $resolve` before the read.',
    '<script>\n  const user = $memo(getUser(id));\n  async function save() {\n    await $resolve(user);\n    send(user.name);\n  }\n</script>',
  ),
  entry(
    'BRM183',
    '$resolve needs a $memo and, as an option, a timeout or a signal',
    '`$resolve` takes the name of a memo, and one object of options at most.',
    'async function save() {\n  const profile = await $resolve(user, { timeout: 5000 });\n}',
  ),
  entry(
    'BRM184',
    '$resolve cannot run where a memo computes or markup renders. Call it in a handler, an effect or a $client callback',
    '`$resolve` waits, so it is called where an event starts the code, not where a memo computes or markup renders.',
    'async function save() {\n  await $resolve(user);\n}',
  ),
  entry(
    'BRM185',
    '<{tag}> cannot be inside <{parent}>: the HTML parser closes or moves it before the page runs. Move it out of the <{parent}>{alternative}',
    'The HTML parser does not keep this nesting. A `<p>` ends at a block element such as `<div>`, an `<a>` or a `<form>` inside the same tag starts again, and a table keeps only table parts. A cell or a caption also ends at a table part, an `<option>` at the next `<option>`, a `<select>` at a nested `<select>`, and a ruby part such as `<rt>` at the next one. A `<colgroup>` keeps only `<col>` and `<template>`, and an `<optgroup>` ends at the next `<optgroup>`. The browser builds a page that differs from the markup, and the start and end markers of a block can land in different parents.',
    '<p>Total: <span>{total}</span></p>\n<div>\n  <p>Total</p>\n</div>',
  ),
  entry(
    'BRM219',
    '<{tag}> needs {implied} around it: the HTML parser adds one, and then the start and end markers of a block land in different parents. Write {implied} yourself',
    'The HTML parser adds the table parts that a `<table>` or a table section needs: a `<tbody>` around a `<tr>`, a `<tbody>` and a `<tr>` around a `<td>` or a `<th>`, a `<tr>` around a cell in a section, a `<colgroup>` around a `<col>`. It puts the part around the block content and its end marker, but not its start marker, so the block cannot find where it ends.',
    '<table>\n  <tbody>\n    #for (row of rows by row.id) {\n      <tr><td>{row.name}</td></tr>\n    }\n  </tbody>\n</table>',
  ),
  entry(
    'BRM187',
    'The {kind} {name} of {component} did not settle: it writes a value that it reads, and runs again without end. Wrap the read or the write in $untrack, or write only when the value changes',
    'In the browser, an effect or an update writes a value that it reads, so each run schedules the next. Past 1000 rounds of effects, or 10000 rounds of updates, in one change, the page stops the loop and sends this error to the nearest `#try` in place of hanging the tab. A production build sends the short form `Update loop {scope}:{name} [BRM187]`.',
    "<script>\n  import { $effect, $signal, $untrack } from 'brumate/signals';\n\n  let query = $signal('');\n  let saves = $signal(0);\n\n  $effect(() => {\n    void query;\n    $untrack(saves++);\n  });\n</script>",
  ),
  entry(
    'BRM188',
    '"{name}" gives a promise, and {place} cannot wait for one. Await it in the code that runs, or read its value with $memo',
    'Markup waits for a promise in text and in attribute values only. An event handler, the key of a `#for`, a `ref` and a `$bind` need the value at once, and the compiler sees that this expression gives a promise: `new Promise(…)`, a call of a server function or of an async function, or a prop typed as a promise.',
    '<button onClick=(() => save(draft))>Save</button>\n#for (user of users by user.id) {\n  <p>{user.name}</p>\n}',
  ),
  entry(
    'BRM024',
    'Expected an event handler',
    'An event attribute has no `=` and no value.',
    '<button onClick=(() => count++)>Add</button>',
  ),
  entry(
    'BRM025',
    'An event handler must be an expression, not a string',
    'The value of an event attribute is a quoted string.',
    '<button onClick=(() => count++)>Add</button>',
  ),
  entry(
    'BRM026',
    'An attribute name can have one ":" namespace',
    'An attribute name has two or more `:`.',
    '<svg xlink:href="#icon"></svg>',
  ),
  entry(
    'BRM027',
    'ref takes $bind, as in ref=$bind(name)',
    '`ref` has a value that is not `$bind(name)`.',
    '<input ref=$bind(input)>',
  ),
  entry(
    'BRM028',
    'prefetch is removed. The code of the page loads when it starts',
    'The `prefetch` attribute no longer exists.',
    '<a href="/about">About</a>',
  ),
  entry(
    'BRM029',
    'Markup is not allowed in attribute values. Use a #template.',
    'An attribute value holds an element.',
    '<List item=row />\n\n#template row(name: string) {\n  <b>{name}</b>\n}',
  ),
  entry(
    'BRM030',
    'Expected an attribute value',
    'An attribute has `=` and nothing after it.',
    '<input value=name>',
  ),
  entry(
    'BRM031',
    'Wrap this attribute value in parentheses',
    'An attribute value without quotes has an operator or a space in it.',
    '<button disabled=(count > 3)>Add</button>',
  ),
  entry(
    'BRM032',
    'Expected ">" to end <{name}>',
    'A tag has text where its `>` belongs.',
    '<input value=name>',
  ),
  entry(
    'BRM033',
    'Expected a quoted value',
    'A `<script>` or `<style>` attribute has `=` without a quoted value.',
    '<script generics="T"></script>',
  ),
  entry(
    'BRM034',
    'Expected {close}',
    'A `<script>` or `<style>` is not closed.',
    '<script>\n  let a = 1;\n</script>',
  ),
  entry(
    'BRM035',
    'Unknown <script> attribute "{name}"',
    'A `<script>` has an attribute other than `module` and `generics`.',
    '<script module>\n  export const MAX = 10;\n</script>',
  ),
  entry(
    'BRM036',
    'A file can have one <script module>',
    'A file has two module scripts.',
    '<script module>\n  export const MAX = 10;\n  export const MIN = 1;\n</script>',
  ),
  entry(
    'BRM037',
    'A file can have one <script>',
    'A file has two instance scripts.',
    '<script>\n  let a = $signal(1);\n  let b = $signal(2);\n</script>',
  ),
  entry(
    'BRM038',
    'lang must be "css", "scss" or "less"',
    'A `<style>` names another language.',
    '<style lang="scss">\n  p {\n    a {\n      color: red;\n    }\n  }\n</style>',
  ),
  entry(
    'BRM189',
    'Unknown <style> attribute "{name}"',
    'A `<style>` has an attribute other than `lang` and `global`.',
    '<style scoped>\n  p {\n    color: red;\n  }\n</style>',
  ),
  entry(
    'BRM207',
    '#reveal has no style of its own',
    'A `<style>` is in the body of a `#reveal`, which only orders the bodies inside it.',
    '<style>\n  p {\n    color: red;\n  }\n</style>\n#reveal {\n  #loading {\n    <p>Loaded</p>\n  }\n}',
  ),
  entry(
    'BRM190',
    'global takes no value, as in <style global>',
    'A `<style global>` gives `global` a value.',
    '<style global="true">\n  p {\n    color: red;\n  }\n</style>',
  ),
  entry(
    'BRM039',
    "#reveal takes an order, 'sequential', 'backwards', 'together' or 'natural', and collapsed, such as #reveal ('sequential', collapsed)",
    '`#reveal` has an option that it does not know.',
    "#reveal ('sequential', collapsed) {\n  …\n}",
  ),
  entry(
    'BRM040',
    "collapsed shows the fallback of the next body to show, so it needs the order 'sequential', not '{order}'",
    '`collapsed` goes with `sequential` only.',
    "#reveal ('sequential', collapsed) {\n  …\n}",
  ),
  entry(
    'BRM041',
    '#reveal has no script of its own',
    'A `#reveal` body starts with a `<script>`.',
    '<script>\n  let open = $signal(false);\n</script>\n#reveal {\n  …\n}',
  ),
  entry(
    'BRM042',
    'Expected "(" after #{keyword}',
    'A block that takes a condition or a list has no `(`.',
    '#if (open) {\n  <p>Open</p>\n}',
  ),
  entry(
    'BRM043',
    'Expected an expression after #{keyword}',
    'The parentheses of a block are empty.',
    '#if (open) {\n  <p>Open</p>\n}',
  ),
  entry(
    'BRM044',
    'Expected "{" after #{keyword}',
    'The header of a block is not followed by `{`.',
    '#if (open) {\n  <p>Open</p>\n}',
  ),
  entry(
    'BRM045',
    'Expected "{" after #switch',
    '`#switch` has no `{` after it.',
    '#switch {\n  #case (tab === 1) {\n    <p>One</p>\n  }\n}',
  ),
  entry(
    'BRM046',
    'The script of a block takes no attributes',
    'A `<script>` at the start of a block has attributes such as `module`.',
    '#for (item of items) {\n  <script>\n    let open = $signal(false);\n  </script>\n  <p>{item}</p>\n}',
  ),
  entry(
    'BRM047',
    '#try needs a #catch block',
    'A `#try` body is not followed by `#catch`.',
    '#try {\n  <p>{load()}</p>\n} #catch (error, reset) {\n  <p>Failed</p>\n}',
  ),
  entry(
    'BRM048',
    'Expected "(error, reset)" after #catch',
    'The header of `#catch` names something other than a plain error name and a plain reset name.',
    '#catch (error, reset) {\n  <p>{String(error)}</p>\n}',
  ),
  entry(
    'BRM049',
    'The trigger of #{keyword} must be "visible", "idle" or "load"',
    'A `#client` block names another trigger.',
    "#client ('idle') {\n  <p>In the browser</p>\n}",
  ),
  entry(
    'BRM050',
    'Unknown block #{keyword}',
    'A `#` starts a block that does not exist.',
    '#if (open) {\n  <p>Open</p>\n}',
  ),
  entry(
    'BRM051',
    'Expected "index of count" after #repeat',
    'The header of `#repeat` is not `index of count`.',
    '#repeat (star of 5) {\n  <i>{star}</i>\n}',
  ),
  entry(
    'BRM052',
    'Expected "item of list" or "item, index of list" after #for',
    'The header of `#for` has no `of`.',
    '#for (item, index of items by item.id) {\n  <li>{item.name}</li>\n}',
  ),
  entry(
    'BRM053',
    'Expected the height of an item in window(height)',
    '`window` after a `#for` header has no height.',
    '#for (row of rows by row.id) window(32) {\n  <tr><td>{row.name}</td></tr>\n}',
  ),
  entry(
    'BRM054',
    'Only #case and #default are allowed in #switch',
    'A `#switch` holds markup other than its cases.',
    '#switch {\n  #case (tab === 1) {\n    <p>One</p>\n  }\n  #default {\n    <p>Other</p>\n  }\n}',
  ),
  entry(
    'BRM055',
    '#default must be the last branch of #switch',
    'A `#case` comes after the `#default`.',
    '#switch {\n  #case (tab === 1) {\n    <p>One</p>\n  }\n  #default {\n    <p>Other</p>\n  }\n}',
  ),
  entry(
    'BRM056',
    'Expected "(" after the name of the template',
    'A `#template` has no parameter list.',
    '#template price(amount: number) {\n  <b>{amount}</b>\n}',
  ),
  entry(
    'BRM057',
    'Expected an expression',
    'An attribute or a block has code that is not an expression.',
    '<p>{count + 1}</p>',
  ),
  entry(
    'BRM058',
    'Expected a binding pattern',
    'The name of a `#for` or `#catch` is not a name or a pattern.',
    '#for ({ id, name } of people by id) {\n  <li>{name}</li>\n}',
  ),
  entry(
    'BRM059',
    'Expected parameters',
    'The parameters of a `#template` are not a parameter list.',
    '#template price(amount: number) {\n  <b>{amount}</b>\n}',
  ),
];

/** Errors about `$signal`, `$memo` and the other compile-time functions. */
const SCRIPT: ErrorEntry[] = [
  entry(
    'BRM060',
    '"{name}" is already declared',
    'Two declarations of one scope have the same name.',
    'let count = $signal(0);\nlet total = $signal(0);',
  ),
  entry(
    'BRM061',
    '{name} takes a handler',
    '`prevent`, `stop`, `once`, `capture` or `transition` has no handler, or `stop`, `once` or `capture` has keys.',
    '<form onSubmit=(prevent(send))></form>',
  ),
  entry(
    'BRM062',
    'Only prevent of a keyboard event takes keys, such as onKeyDown',
    'Keys are given to `prevent` of an event that is not `onKeyDown`, `onKeyUp` or `onKeyPress`.',
    "<ul onKeyDown=(prevent(move, 'ArrowDown'))></ul>",
  ),
  entry(
    'BRM063',
    "Name each key of prevent as a string of its event.key, such as 'ArrowDown', 'Space' or 'a', with a modifier to hold if it needs one, such as 'Mod+ArrowDown'",
    'A key of `prevent` is not a string literal of an `event.key`.',
    "<ul onKeyDown=(prevent(move, 'ArrowDown', 'Mod+ArrowUp'))></ul>",
  ),
  entry(
    'BRM064',
    "Name each key of prevent as a string, such as 'Enter'",
    'A key of `prevent` is not a string literal.',
    "<input onKeyDown=(prevent(submit, 'Enter'))>",
  ),
  entry(
    'BRM065',
    'Server function "{name}" must be async',
    "A function with `'use server'` is not `async`.",
    "async function save(list: string[]) {\n  'use server';\n  await db.save(list);\n}",
  ),
  entry(
    'BRM066',
    'The module script cannot have a default export',
    '`<script module>` has `export default`.',
    '<script module>\n  export const MAX = 10;\n</script>',
  ),
  entry(
    'BRM067',
    'A script cannot export values. Use <script module>',
    'The instance script has an `export`.',
    '<script module>\n  export const MAX = 10;\n</script>',
  ),
  entry(
    'BRM068',
    '$title takes one argument, the title',
    '`$title` has no argument or more than one.',
    "$title('Todos');",
  ),
  entry(
    'BRM069',
    'await works with $memo, not {name}',
    'A declaration awaits a compile-time function other than `$memo`.',
    'const user = $memo(await load(id));',
  ),
  entry(
    'BRM070',
    '$props() can only be called in the component script',
    '`$props()` is in a module script or a function.',
    'const { name } = $props<{ name: string }>();',
  ),
  entry(
    'BRM071',
    'Assign $props() to a const or a let',
    'The result of `$props()` is not assigned with `const` or `let`.',
    'const { name } = $props<{ name: string }>();',
  ),
  entry(
    'BRM072',
    '$props() takes no arguments',
    '`$props()` has an argument.',
    'const { name } = $props<{ name: string }>();',
  ),
  entry(
    'BRM073',
    'Assign $props() to a name or an object pattern',
    '`$props()` is assigned to an array pattern.',
    'const { name } = $props<{ name: string }>();',
  ),
  entry(
    'BRM074',
    'Create an ID with "const name = $id()"',
    '`$id()` is not the value of a `const`.',
    'const field = $id();',
  ),
  entry('BRM075', '$id takes no arguments', '`$id` has an argument.', 'const field = $id();'),
  entry(
    'BRM076',
    '$isPassed takes a prop that the component destructures, such as $isPassed(value)',
    'The argument of `$isPassed` is not a prop of the component.',
    'let { value } = $props<{ value?: Bindable<string> }>();\nconst passed = $isPassed(value);',
  ),
  entry(
    'BRM077',
    '$navigation takes no arguments',
    '`$navigation` has an argument.',
    'const navigation = $navigation();',
  ),
  entry(
    'BRM078',
    '$route takes at most one argument, the path of the route',
    '`$route` has more than one argument.',
    "const route = $route('/posts/[id]');",
  ),
  entry(
    'BRM079',
    'Read a context with "const name = $getContext(Context)"',
    '`$getContext` is not the value of a `const`.',
    'const theme = $getContext(ThemeContext);',
  ),
  entry(
    'BRM080',
    '$getContext takes the context, and a fallback for a read without a provider',
    '`$getContext` has no argument or more than two.',
    'const theme = $getContext(ThemeContext);\nconst locale = $getContext(LocaleContext, undefined);',
  ),
  entry(
    'BRM081',
    '$setContext takes two arguments, the context and the value',
    '`$setContext` has fewer or more than two arguments.',
    '$setContext(ThemeContext, theme);',
  ),
  entry(
    'BRM082',
    'Declare the result of a form with "const name = $action(serverFunction)"',
    '`$action` is not the value of a `const`.',
    'const result = $action(save);',
  ),
  entry(
    'BRM083',
    '$action needs a server function of this file as its only argument',
    '`$action` has no argument, or more than one.',
    'const result = $action(save);',
  ),
  entry(
    'BRM084',
    '$action needs a server function of this file, and {name} is not one',
    "The argument of `$action` is not a function with `'use server'` in this file.",
    "async function save(data: FormData) {\n  'use server';\n}\nconst result = $action(save);",
  ),
  entry(
    'BRM085',
    'Declare {name} with const',
    '`$debounced` or `$throttled` is declared with `let`.',
    'const query = $debounced(text, 300);',
  ),
  entry(
    'BRM086',
    '{name} cannot be destructured',
    'A signal, a memo or another value of a compile-time function is declared with a pattern.',
    'let count = $signal(0);',
  ),
  entry(
    'BRM087',
    '{name} takes a value and a wait in milliseconds',
    '`$debounced` or `$throttled` does not have both arguments.',
    'const query = $debounced(text, 300);',
  ),
  entry(
    'BRM088',
    'The wait of {name} must be a number of milliseconds, such as 300',
    'The wait of `$debounced` or `$throttled` is not a number literal.',
    'const query = $debounced(text, 300);',
  ),
  entry(
    'BRM089',
    'Declare {name} with {expected}',
    '`$signal` and `$optimistic` need `let`, and `$memo` needs `const`.',
    'let count = $signal(0);\nconst double = $memo(count * 2);',
  ),
  entry(
    'BRM090',
    '{name} takes one argument',
    '`$signal`, `$memo` or `$optimistic` has more than one argument.',
    'let count = $signal(0);',
  ),
  entry(
    'BRM091',
    '{name} needs a value',
    '`$memo` or `$optimistic` has no argument.',
    'const double = $memo(count * 2);',
  ),
  entry(
    'BRM092',
    '$optimistic needs the name of a value, such as a memo',
    'The argument of `$optimistic` is not a name.',
    'let shown = $optimistic(items);',
  ),
  entry(
    'BRM093',
    '{name} does not return a value',
    '`$effect` or `$client` is assigned to a name.',
    '$effect(() => {\n  document.title = title;\n});',
  ),
  entry(
    'BRM094',
    '{name} needs a function',
    '`$effect` or `$client` has no function as its callback.',
    '$effect(() => {\n  document.title = title;\n});',
  ),
  entry(
    'BRM095',
    'The callback of {name} takes no parameters',
    'The callback of `$effect` or `$client` has parameters.',
    '$effect(() => {\n  document.title = title;\n});',
  ),
  entry(
    'BRM097',
    '$effect takes one argument',
    '`$effect` has more than one argument.',
    '$effect(() => {\n  document.title = title;\n});',
  ),
  entry(
    'BRM098',
    'The trigger of $client must be "visible", "idle" or "load"',
    'The second argument of `$client` is another string.',
    "$client(() => {\n  measure();\n}, 'idle');",
  ),
  entry(
    'BRM099',
    '$handler needs a function as its first argument: a function expression, a function of the script, or one of them in a wrapper of brumate/events',
    'The first argument of `$handler` is not a function.',
    'onClick: $handler(prevent(removeAt), index),',
  ),
  entry(
    'BRM100',
    'The handler reads "{name}", a value of the function around $handler, which the browser does not have. Pass it as an argument: $handler(fn, {name})',
    'A handler reads a local value of the function that calls `$handler`.',
    'onClick: $handler(removeAt, index),',
  ),
  entry(
    'BRM101',
    'The arguments of $handler cannot be spread',
    '`$handler` has a spread argument.',
    'onClick: $handler(removeAt, index, kind),',
  ),
  entry(
    'BRM102',
    'The second argument of $bind is a function that takes the new value: a function expression, or a function of the script',
    'The setter of `$bind` is not a function.',
    '<Toggle on=$bind(open, (next) => (open = next)) />',
  ),
  entry(
    'BRM103',
    'The setter reads "{name}", a value of the function around $bind, which the browser does not have',
    'The setter of `$bind` reads a local value that is not a value of the component.',
    '<Toggle on=$bind(open, (next) => (open = next)) />',
  ),
  entry(
    'BRM104',
    'Pass $bind(name) as the value of a prop of a component, or of value or checked of an input, a select or a textarea',
    '`$bind` is somewhere else, such as on a `class` or a `<div>`.',
    '<input value=$bind(draft)>',
  ),
  entry(
    'BRM105',
    '$bind takes the name of a signal, and a function that writes it, such as $bind(open) or $bind(open, (next) => (open = next))',
    '`$bind` has no argument, or an argument that is not a name.',
    '<Toggle on=$bind(open) />',
  ),
  entry(
    'BRM106',
    '$bind takes a signal, or a prop that the component destructures with let, and "{name}" is not one',
    'The name in `$bind` is a memo, a const prop or another value.',
    'let open = $signal(false);\n<Toggle on=$bind(open) />',
  ),
  entry(
    'BRM107',
    '$isBound takes a prop that the component destructures with let, such as $isBound(open)',
    'The argument of `$isBound` is not a `let` prop.',
    'let { open } = $props<{ open?: Bindable<boolean> }>();\nconst bound = () => $isBound(open);',
  ),
  entry(
    'BRM108',
    '$isPending needs async $memos as its arguments',
    'An argument of `$isPending` is not a memo that holds a promise, or the call has none.',
    'const results = $memo(search(query));\n#if ($isPending(results)) {\n  <p>Searching…</p>\n}',
  ),
  entry(
    'BRM109',
    '$produce needs a signal as its first argument',
    'The first argument of `$produce` is not a signal.',
    '$produce(todos, (draft) => {\n  draft.push(todo);\n});',
  ),
  entry(
    'BRM110',
    '$produce needs a recipe function as its second argument',
    'The second argument of `$produce` is not a function.',
    '$produce(todos, (draft) => {\n  draft.push(todo);\n});',
  ),
  entry(
    'BRM111',
    '"{name}" is reserved. Brumate writes the attributes that start with "b-"',
    'An attribute starts with `b-`.',
    '<div data-id=id></div>',
  ),
  entry(
    'BRM112',
    '"{name}" is not declared',
    'The name in `ref=$bind(name)` is not a value of the component.',
    'let input = $signal<HTMLInputElement>();\n<input ref=$bind(input)>',
  ),
  entry(
    'BRM113',
    'ref takes a $signal, or a prop that the component destructures with let, but "{name}" is {kind}',
    'The name in `ref=$bind(name)` is a memo, a const prop or another value.',
    'let input = $signal<HTMLInputElement>();\n<input ref=$bind(input)>',
  ),
  entry(
    'BRM114',
    'The prop "{name}" is not Bindable. Type it as Bindable<HTMLElement>, so a parent can bind it',
    'A `let` prop is used as a `ref` and its type is not `Bindable`.',
    'let { ref } = $props<{ ref?: Bindable<HTMLButtonElement> }>();',
  ),
  entry(
    'BRM115',
    '"{name}" is the props object, so read one key at a time, destructure it, or spread it in markup',
    'The props object or the rest of `$props()` is used as a whole outside a markup spread: spread in code, passed to a function, `$memo`, `$setContext`, a signal or a variable, or given as a value in markup, such as `title=rest` or `<Badge {rest} />`. The copy loses the `ref` and the live props. A spread may hold the rest as a branch of `?:`, `&&`, `||` or `??` next to an object literal, `undefined`, `null` or `false`, such as `{...(open ? rest : {})}`.',
    'const { class: className, ...rest } = $props();\n<button {...rest} class=className>',
  ),
  entry(
    'BRM116',
    '"{name}" is the props object, and props are read-only. Copy the key to a $signal or a $memo to change it',
    'Code assigns to, updates or deletes a key of the props object or of the rest of `$props()`.',
    "let title = $signal('');\ntitle = 'New';",
  ),
  entry(
    'BRM117',
    'Cannot assign to {kind} "{name}"{hint}',
    'Code writes a memo, a const prop, a module signal of an import or another value that cannot change.',
    'let count = $signal(0);\ncount = 5;',
  ),
  entry(
    'BRM118',
    'Signal "{name}" can only be written in event handlers, effects, $client callbacks and functions',
    'Setup code, which runs on the server, writes a signal.',
    'let count = $signal(5);',
  ),
  entry(
    'BRM119',
    'Server function "{name}" captures "{variable}". Pass it as an argument',
    'A server function reads a variable of the instance script.',
    "async function save(user: string) {\n  'use server';\n}",
  ),
  entry(
    'BRM120',
    '$optimistic follows a memo, an action or a prop, not a signal',
    'The source of `$optimistic` is a signal.',
    'let shown = $optimistic(items);',
  ),
  entry(
    'BRM121',
    'Declare server functions at the top level of a script',
    "A function with `'use server'` is inside another function or a block.",
    "async function save() {\n  'use server';\n}",
  ),
  entry(
    'BRM122',
    '{name} cannot be used here',
    'A compile-time function is used where it is not allowed.',
    'let count = $signal(0);',
  ),
  entry(
    'BRM123',
    'Call $setContext at the top level of a script',
    '`$setContext` is inside a function or a block of code.',
    '$setContext(ThemeContext, theme);',
  ),
  entry(
    'BRM124',
    'Call $title at the top level of a script',
    '`$title` is inside a function or a block of code.',
    "$title('Todos');",
  ),
  entry(
    'BRM125',
    'Create an ID with "const name = $id()" at the top level of a script',
    '`$id` is inside a function or a block of code.',
    'const field = $id();',
  ),
  entry(
    'BRM126',
    'Check a prop with "const name = $isPassed(prop)" at the top level of the component script',
    '`$isPassed` is inside a function or a block of code.',
    'const passed = $isPassed(value);',
  ),
  entry(
    'BRM127',
    'Read a context with "const name = $getContext(Context)" at the top level of a script',
    '`$getContext` is inside a function or a block of code.',
    'const theme = $getContext(ThemeContext);',
  ),
  entry(
    'BRM128',
    'Read the route with "const name = $route()" at the top level of a script',
    '`$route` is inside a function or a block of code.',
    'const route = $route();',
  ),
  entry(
    'BRM129',
    'Read the navigation with "const name = $navigation()" at the top level of a script',
    '`$navigation` is inside a function or a block of code.',
    'const navigation = $navigation();',
  ),
  entry(
    'BRM130',
    'Call $props() as the value of a const in the component script',
    '`$props` is used in another place than `const { … } = $props()`.',
    'const { name } = $props<{ name: string }>();',
  ),
  entry(
    'BRM131',
    'Declare a signal with "let name = $signal(value)" at the top level of a script',
    '`$signal` is inside a function or a block of code.',
    'let count = $signal(0);',
  ),
  entry(
    'BRM132',
    'Declare a memo with "const name = $memo(value)" at the top level of a script',
    '`$memo` is inside a function or a block of code.',
    'const double = $memo(count * 2);',
  ),
  entry(
    'BRM202',
    '$gate takes a value and a function, as in $gate(value, (prev, next) => next > prev)',
    '`$gate` does not have a value and a guard function as its two arguments. The guard is an arrow function or a function expression.',
    'const query = $gate(input, (_, next) => next.length >= 2);',
  ),
  entry(
    'BRM203',
    '$gate takes a value that is ready. Use $memo for a promise or a server function',
    'The value of `$gate` awaits or calls a server function. The compiler catches these two; any other promise or stream, such as a call of a local async function, throws when the value is computed. A gate holds a value that the guard can compare, so it does not wait for one.',
    'const query = $gate(input, (_, next) => next.length >= 2);',
  ),
  entry(
    'BRM204',
    'Declare a gated value with "const name = $gate(value, (prev, next) => boolean)" at the top level of a script',
    '`$gate` is inside a function or a block of code.',
    'const query = $gate(input, (_, next) => next.length >= 2);',
  ),
  entry(
    'BRM133',
    'Declare a debounced value with "const name = $debounced(value, ms)" at the top level of a script',
    '`$debounced` is inside a function or a block of code.',
    'const query = $debounced(text, 300);',
  ),
  entry(
    'BRM134',
    'Declare a throttled value with "const name = $throttled(value, ms)" at the top level of a script',
    '`$throttled` is inside a function or a block of code.',
    'const position = $throttled(pointer, 100);',
  ),
  entry(
    'BRM135',
    'Declare an optimistic value with "let name = $optimistic(source)" at the top level of a script',
    '`$optimistic` is inside a function or a block of code.',
    'let shown = $optimistic(items);',
  ),
  entry(
    'BRM136',
    'Declare the result of a form with "const name = $action(serverFunction)" at the top level of a script',
    '`$action` is inside a function or a block of code.',
    'const result = $action(save);',
  ),
  entry(
    'BRM137',
    'Call $effect at the top level of a script',
    '`$effect` is inside a function or a block of code.',
    '$effect(() => {\n  document.title = title;\n});',
  ),
  entry(
    'BRM138',
    'Call $client at the top level of a script',
    '`$client` is inside a function or a block of code.',
    "$client(() => {\n  measure();\n}, 'idle');",
  ),
  entry(
    'BRM139',
    '$ref is not supported. Use a $signal with ref=$bind(name)',
    '`$ref` was removed.',
    'let input = $signal<HTMLInputElement>();\n<input ref=$bind(input)>',
  ),
  entry(
    'BRM140',
    '$watch is not supported. Use $effect',
    '`$watch` was removed.',
    '$effect(() => {\n  save(value);\n});',
  ),
  entry(
    'BRM141',
    '$settled is not supported. Use $client',
    '`$settled` was removed.',
    '$client(() => {\n  measure();\n});',
  ),
  entry(
    'BRM142',
    '$cleanup is not supported. Return a cleanup function from $effect or $client',
    '`$cleanup` was removed.',
    '$effect(() => {\n  const timer = setInterval(tick, 1000);\n  return () => clearInterval(timer);\n});',
  ),
  entry(
    'BRM191',
    'Read a store with "const name = $store(source)" or "let name = $store(source)" at the top level of a script',
    '`$store` is not the whole value of a `const` or `let` at the top level of a script.',
    "import { theme } from './theme';\nconst value = $store(theme);",
  ),
  entry(
    'BRM192',
    '$store takes one argument, a store',
    '`$store` has no argument, or more than one.',
    'const field = $getContext(Field);\nconst state = $store(field.state);',
  ),
  entry(
    'BRM193',
    '$toStore takes one argument, a memo, a signal or a prop, as a value of $setContext',
    '`$toStore` has no argument or more than one, or it is not a value of `$setContext`, alone or as a key of an object or an item of a list.',
    '$setContext(Field, { state: $toStore(state), pick });',
  ),
  entry(
    'BRM195',
    '$store gives one name, not a pattern such as { a }',
    '`$store` initializes a pattern.',
    'const value = $store(source);',
  ),
  entry(
    'BRM196',
    'The context value reads "{name}", which changes, but a context value is read once. Put it in a store with $toStore, or read it inside a function',
    'The value of `$setContext` reads a signal, a memo, a prop or a `$bind` value that changes in the browser, and a context is read once, so readers would keep the first value. A call or an immediately invoked function in the value that reads such a name is not reported, and freezes the same way.',
    '$setContext(Field, { state: $toStore(state), pick: () => value });',
  ),
  entry(
    'BRM197',
    'Read a context that may have no provider with "const name = $getContext(Context, undefined)", and a store in it with "const state = name ? $store(name.key) : undefined", with const and no other test',
    'A read of a context that may have no provider has another shape: `$hasContext`, which is removed, `$store(name?.key)`, a `let` or another test in the guard, an `else` that is not `undefined`, a guard on a name that is not the optional value of `$getContext(Context, undefined)`, or a key of that value read without the guard.',
    'const field = $getContext(Field, undefined);\nconst state = field ? $store(field.state) : undefined;',
  ),
  entry(
    'BRM198',
    'The source of $store gives its store at once, so it cannot await or call a server function',
    'The source of `$store` awaits, or calls a server function. The browser runs the source again when the page resumes, and links the store in the same pass, so the source must give the store, not a promise of it.',
    "import { theme } from './theme';\nconst value = $store(theme);",
  ),
  entry(
    'BRM199',
    '$store takes a store. Read the store of a context with "$store($getContext(Context))", or give a store as the fallback, "$store($getContext(Context, store(value)))"',
    '`$store` reads a context that the file names in `$getContext` or `$setContext`, `undefined`, `null`, or `$getContext` with a literal fallback, which is no store. A context that the file only imports is found when the page renders, as a `TypeError`.',
    "const level = $store($getContext(LevelContext));\nconst locale = $store($getContext(LocaleContext, store('en-US')));",
  ),
  entry(
    'BRM200',
    'The value of bridge() must be a module-level export of a script file or of <script module>, as "export const name = bridge({ … })"',
    'A call of `bridge` from `brumate/store` is in the script of a component, or in a function, or is not the value of an exported `const`. The page state names a bridge by its module and its export, so the browser can load it.',
    "// bears.ts, or the <script module> of a component\nimport { bridge } from 'brumate/store';\nexport const bearStore = bridge({ create, get, subscribe });",
  ),
  entry(
    'BRM144',
    '$get is not supported. Signals cannot leave the file',
    '`$get` was removed. A signal never leaves its file.',
    '// Pass the value, or a function that writes it.\nonChange=((next) => (count = next))',
  ),
  entry(
    'BRM145',
    '$set is not supported. Signals cannot leave the file',
    '`$set` was removed. A signal never leaves its file.',
    '// Pass the value, or a function that writes it.\nonChange=((next) => (count = next))',
  ),
  entry(
    'BRM146',
    "{name} was renamed to {renamed}. Import {renamed} from '{module}'",
    'The file imports a name that the compiler knew before it was renamed.',
    "import { $signal } from 'brumate/signals';",
  ),
  entry(
    'BRM147',
    "Import {name} from '{module}'",
    'The file calls a compile-time function that it does not import.',
    "import { $signal } from 'brumate/signals';",
  ),
];

/** Errors about the code that the browser gets, and the markup that the browser renders. */
const OUTPUT: ErrorEntry[] = [
  entry(
    'BRM148',
    '"{name}" holds a new {kind}, which cannot be sent to the browser, and code that runs in the browser reads it{reader}. Use it in a server function, or create it in the browser, such as in $client',
    'A value that cannot be sent to the browser, such as a database client, is read by code that runs there.',
    "async function list() {\n  'use server';\n  return db.all();\n}",
  ),
  entry(
    'BRM149',
    '{what} is read by code that runs in the browser ({site}). Read it in a server function',
    'Code that runs in the browser reads an environment variable of the server.',
    "async function key() {\n  'use server';\n  return env.API_KEY;\n}",
  ),
  entry(
    'BRM150',
    '"{name}" holds {what} and code that runs in the browser reads it. Keep server variables out of values that the browser reads',
    'A value holds an environment variable of the server, and the browser reads the value.',
    "async function key() {\n  'use server';\n  return env.API_KEY;\n}",
  ),
  entry(
    'BRM151',
    '#defer cannot be inside a #client body',
    'A `#defer` is in markup that only the browser renders.',
    '#defer {\n  <Comments />\n}',
  ),
  entry(
    'BRM152',
    '#defer cannot be in markup that the browser renders',
    'A `#defer` is in a body that the browser adds later, such as the body of a changing `#if`.',
    '#defer {\n  <Comments />\n}',
  ),
  entry(
    'BRM153',
    'A value that changes in <{tag}> must be its whole content, such as <{tag}>{`Count ${count}`}</{tag}>',
    'A `<title>`, `<textarea>`, `<style>` or `<script>` holds a changing value next to other content.',
    '<textarea>{`Count ${count}`}</textarea>',
  ),
  entry(
    'BRM154',
    'Put <title> in #head, as <meta> and <link>, such as #head { <title>{`${count} left`}</title> }',
    'A `<title>` is outside `#head`.',
    '#head {\n  <title>{`${count} left`}</title>\n}',
  ),
  entry(
    'BRM155',
    'A dynamic tag that changes on the client is not supported yet',
    'No `.brm` file reaches it today: the parser keys every dynamic tag, and a `<{tag}>` whose tag a handler changes compiles. It is kept for a tag that the compiler could not update.',
    '<{tag} class="title">Title</>',
  ),
  entry(
    'BRM156',
    'Code that the browser updates can await only a memo. Load the promise in a memo instead',
    'Code that runs again in the browser awaits something other than a memo.',
    'const user = $memo(await load(id));',
  ),
  entry(
    'BRM157',
    'Markup that the browser renders can await only a memo. Load the promise in a memo instead',
    'Markup that the browser renders awaits something other than a memo.',
    'const user = $memo(await load(id));',
  ),
  entry(
    'BRM158',
    'This attribute cannot change on the client yet',
    'The name or the value of an attribute with a computed name, as in `[name]=value`, changes in the browser.',
    '<div class=(open ? "open" : "closed")></div>',
  ),
  entry(
    'BRM159',
    'This computed attribute has a name or value with no code in the browser, so it cannot stay when the attributes of the element update',
    'An element has a computed attribute, as in `[name]=(value)`, and a spread or another computed attribute that can change. The name or the value is a constant, or a signal that nothing writes, so the browser has no code for it, and an update of the element would remove the attribute. Make both a signal that the page writes, or write the attribute without brackets.',
    "let name = $signal('data-x');\nlet value = $signal('on');\n\n<button onClick=(() => ((name = 'data-y'), (value = 'off')))>Change</button>\n<p {...props} [name]=(value)></p>\n<p {...props} data-x=\"on\"></p>",
  ),
  entry(
    'BRM160',
    'Destructuring assignment to a signal is not supported in client code yet',
    'Code that runs in the browser writes a signal in a destructuring assignment.',
    '[first, second] = pair;\n// Write each signal on its own:\nfirst = pair[0];\nsecond = pair[1];',
  ),
  entry(
    'BRM161',
    'Assign to "{name}" with = instead of {op}',
    'An optimistic value is changed with `++` or `--`.',
    'shown = shown + 1;',
  ),
  entry(
    'BRM162',
    'Invalid CSS: {message}',
    'A `<style>` has CSS that does not parse.',
    '<style>\n  p {\n    color: red;\n  }\n</style>',
  ),
  entry(
    'BRM163',
    'Module functions call each other too deeply. A module function cannot call itself',
    'A function of a module of reactive logic calls itself, or a loop of functions call each other.',
    'function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
];

/** Errors about modules of reactive logic, such as `counter.brm.ts`. */
const MODULES: ErrorEntry[] = [
  entry(
    'BRM164',
    'Destructure what {name} returns, as in const { value } = {name}(…)',
    'The result of a module function is kept as one object.',
    'const { count, increment } = counter(0);',
  ),
  entry(
    'BRM165',
    'Declare what {name} returns with const',
    'The result of a module function is declared with `let`.',
    'const { count, increment } = counter(0);',
  ),
  entry(
    'BRM166',
    'Call {name} at the top level of a script, as in const { value } = {name}(…). Its signals become values of the component, so it cannot run in a function, a condition or a loop',
    'A module function is called inside a function, a condition or a loop.',
    'const { count, increment } = counter(0);',
  ),
  entry(
    'BRM167',
    'Cannot read {specifier}',
    'The module that the component imports is not on disk.',
    "import { counter } from './counter.brm.ts';",
  ),
  entry(
    'BRM168',
    '{specifier} does not export a function named {name}',
    'The import names a function that the module does not export.',
    'export function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
  entry(
    'BRM169',
    '{name} needs a body that ends with return { … }',
    'A module function is an arrow function with an expression body.',
    'export function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
  entry(
    'BRM170',
    '{name} must end with return { … }, an object of what it gives',
    'A module function does not end with `return { … }`.',
    'export function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
  entry(
    'BRM171',
    '{name} can return only at its end',
    'A module function returns in the middle of its body.',
    'export function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
  entry(
    'BRM172',
    'Destructure {name} with plain names, as in const { value, other: renamed } = {name}(…)',
    'The result of a module function is destructured with a default, a nested pattern or a rest.',
    'const { count, increment: add } = counter(0);',
  ),
  entry(
    'BRM173',
    '{name} must return an object with plain keys',
    'The returned object has a computed key, a spread or a method.',
    'return { count, increment };',
  ),
  entry(
    'BRM174',
    '{name} cannot return getters or setters. Return the values themselves',
    'The returned object has a getter or a setter.',
    'return { count, increment };',
  ),
  entry(
    'BRM175',
    '{name} does not return {key}',
    'The component destructures a name that the module function does not return.',
    'const { count } = counter(0);',
  ),
  entry(
    'BRM176',
    '{name} returns {local} as {first} and as {key}. Return each local once, and give the other key a function of its own',
    'A module function returns one local under two keys.',
    'return { count, increment };',
  ),
  entry(
    'BRM177',
    '{name} is declared twice',
    'A name of the module function is also a name of the component.',
    'const { count: first } = counter(0);\nconst { count: second } = counter(10);',
  ),
  entry(
    'BRM178',
    'Parameters of {name} must be plain names',
    'A module function has a destructured or default parameter.',
    'export function counter(start: number) {\n  let count = $signal(start);\n  return { count };\n}',
  ),
  entry(
    'BRM179',
    '{name} reads {local}, which {specifier} does not export. Export it, so the component can import it',
    'A module function reads a value of its module that is not exported.',
    'export const STEP = 1;',
  ),
  entry(
    'BRM211',
    '{name} cannot be compiled in a module{reason}. {fix}',
    'A module uses a form that its top-level values cannot compile: a compile-time function that needs a component, such as `$effect`, at the top level, a gate or timed value that awaits, a memo, gate or timed value that calls a function it cannot follow, a form with the wrong arguments, or a signal in a destructuring write.',
    'export let count = $signal(0);\nexport const double = $memo(count * 2);',
  ),
  entry(
    'BRM208',
    '"{name}" is a signal of {module}, and a file of plain code gets its store, not its value. {fix}',
    'A `.ts` or `.js` file imports a signal or a memo that a module declares at its top level. TypeScript types it as its value, and it is a store.',
    "// cart.brm.ts\nexport let items = $signal<number[]>([]);\nexport function count(): number {\n  return items.length;\n}\n\n// plain.ts\nimport { count } from './cart.brm.ts';",
  ),
  entry(
    'BRM209',
    '"{name}" is written only by this effect. Use {form}',
    'A warning. An `$effect` only assigns signals that nothing else writes, so each signal is a memo written the long way, and the page updates twice for one change. With one assignment and no `if`, the message gives the memo. An effect with a call, an `await`, a cleanup or a signal that a handler, another effect or a `$bind` also writes stays quiet.',
    'let count = $signal(0);\nconst message = $memo(`Clicked ${count} times`);',
  ),
  entry(
    'BRM212',
    'A <script> with src is not inline. Give it src or inline, not both',
    'A `<script>` in markup has both `src` and `inline`. `src` loads a file, and `inline` marks code that is written in the file.',
    '<script src="https://example.com/chat.js" trigger="idle"></script>',
  ),
  entry(
    'BRM213',
    'A <script> with src has no code inside. Write the code in <script inline>',
    'A `<script src>` in markup has text inside. The browser ignores it.',
    '<script inline trigger="idle">\n  window.dataLayer = [];\n</script>',
  ),
  entry(
    'BRM214',
    'The trigger of a <script> is a plain string: idle, visible, interaction or load',
    'The `trigger` of a `<script>` in markup is code in braces, has no value, or names another trigger.',
    '<script src="https://example.com/chat.js" trigger="interaction"></script>',
  ),
  entry(
    'BRM215',
    'A script in #head cannot wait to be visible, since no element follows it. Use idle or interaction',
    'A `<script trigger="visible">` is in `#head`. `visible` waits for the element after the script to come into view.',
    '#head {\n  <script src="https://example.com/chat.js" trigger="idle"></script>\n}',
  ),
  entry(
    'BRM216',
    'A script with a trigger runs once per page, so data-rerun does not apply. Remove one of them',
    'A `<script>` in markup has `trigger` and `data-rerun`. A script with a trigger never runs again after a navigation.',
    '<script src="https://example.com/chat.js" trigger="idle"></script>',
  ),
  entry(
    'BRM217',
    '#defer cannot be in the content of <{name}>, which can render it in the browser. Use #loading with a server function',
    'A `#defer` is in the children of a component from another file, or in a `#template` that the page passes to it as a prop. The component can render them in the browser, such as an overlay that opens. The server cannot render the block again, so its body may never load.',
    '#loading {\n  <Comments />\n}',
  ),
  entry(
    'BRM218',
    'Syntax error in the script code: {message}',
    'The parser of the script code found a syntax error in a script, a `.brm.ts` module or an expression in markup. The message that follows is the one of the parser, and the place is where it stopped.',
    'let total = 1 + 2;',
  ),
];

export const ERRORS: readonly ErrorEntry[] = [...SYNTAX, ...SCRIPT, ...OUTPUT, ...MODULES];

/** True when a message that the compiler reported has the form of an entry. */
export function matchesError(error: ErrorEntry, message: string): boolean {
  const escaped: string[] = [];
  for (const part of error.message.split(/\{\w+\}/)) {
    escaped.push(part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  const pattern = escaped.join('[\\s\\S]*?');
  return new RegExp(`^${pattern}$`).test(message);
}

/**
 * The entry for a message that the compiler reported. The place of the
 * error, as in `(File.brm:3:7)`, can follow the message.
 */
export function findError(message: string): ErrorEntry | undefined {
  const bare = message.replace(/(?:\s\([^()]*:\d+:\d+\))+$/, '').replace(/\s\[BRM\d+\]$/, '');
  // Of the entries that match, the one with the most fixed text is the most specific.
  function fixed(error: ErrorEntry): number {
    return error.message.replace(/\{\w+\}/g, '').length;
  }
  let found: ErrorEntry | undefined;
  for (const error of ERRORS) {
    if (matchesError(error, bare) && (!found || fixed(error) > fixed(found))) {
      found = error;
    }
  }
  return found;
}

/** The text of references/errors.md. */
export function renderErrors(): string {
  const lines = [
    '# Errors',
    '',
    'The compiler reports each error with the place in the file, as `message (File.brm:line:column)`. This page lists every message, with its cause and the form to write instead. A `{name}` is a part that varies.',
    '',
    'It is generated from `src/error-catalog.ts`. Do not edit it by hand.',
  ];
  for (const error of ERRORS) {
    lines.push('', `## ${error.code ? `${error.code}: ` : ''}${error.message}`, '', error.cause);
    if (error.link) {
      lines.push('', error.link);
    }
    lines.push('', '```brm fragment', error.fix, '```');
  }
  return `${lines.join('\n')}\n`;
}

/** The text of website/docs/errors.md: one section for each code. */
export function renderErrorsPage(): string {
  const lines = [
    '---',
    'type: reference',
    '---',
    '',
    '# Compile errors',
    '',
    'Each compile error of brumate has a code. The code is part of the message, and `brumate check` prints it with a link to its section here. A `{name}` in a message is a part that varies.',
    '',
    'This page is generated from `packages/brumate/src/error-catalog.ts`. Do not edit it by hand.',
  ];
  for (const error of ERRORS) {
    lines.push('', `## ${error.code}`, '', `\`${error.message}\``, '', error.cause);
    lines.push('', `\`\`\`${fenceLanguage(error.fix)}`, error.fix, '```');
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The language of the code block of a fix on the site: `brm` when it has markup, and `ts` when it
 * is only script code, which the `.brm` highlighter would color as text.
 */
function fenceLanguage(fix: string): 'brm' | 'ts' {
  return /^\s*(?:<[A-Za-z/!]|#[a-z]+\b|\{)/m.test(fix) ? 'brm' : 'ts';
}
