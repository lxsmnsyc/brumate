import type {
  Attribute,
  Block,
  Body,
  Branch,
  ClientTrigger,
  DynamicTagNode,
  ElementNode,
  EventAttribute,
  Expression,
  ForBlock,
  FragmentNode,
  KeyBlock,
  Markup,
  Reveal,
  RevealOrder,
  SFCFile,
  Script,
  ScriptTrigger,
  Style,
  TemplateDecl,
} from './ast.ts';
import { createFail } from './error.ts';
import { camelEventName, noHandlerFix } from './event-names.ts';
import type { Fail } from './error.ts';
import { parseExpression, parseParameters, parsePattern, parseScript } from './oxc.ts';
import type { oxc } from './oxc.ts';
import {
  findTopLevel,
  isIdentifierPart,
  isIdentifierStart,
  isWhitespace,
  readIdentifier,
  skipBalanced,
  skipComment,
  skipRegExp,
  skipString,
  skipTemplate,
} from './scan.ts';

// The wrappers of brumate/events that write a modifier.
const WRAPPERS = new Set(['prevent', 'stop', 'once', 'capture']);

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** The keywords that open a block. The highlighter lists the same ones. */
export const BLOCK_KEYWORDS: Set<string> = new Set([
  'if',
  'for',
  'repeat',
  'switch',
  'key',
  'try',
  'loading',
  'portal',
  'head',
  'client',
  'offscreen',
  'reveal',
  // Reserved for a future block, so it is an error and not text.
  'defer',
  'template',
]);

/** The keywords of the branches of a block. */
export const BRANCH_KEYWORDS: Set<string> = new Set(['else', 'catch', 'case', 'default']);

const CLIENT_TRIGGERS = new Set<string>(['visible', 'idle', 'load']);

const SCRIPT_TRIGGERS = new Set<string>(['idle', 'visible', 'interaction', 'load']);

/** The open tag of a script that has `src` or `inline`, which makes it markup. */
const MARKUP_SCRIPT = /^<script((?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*)>/;
const MARKUP_SCRIPT_MARK = /(?:^|\s)(?:src|inline)(?=[\s=/>]|$)/;

type Mode = 'file' | 'body' | 'element';

export interface ParseOptions {
  /** Used for error messages. */
  filename?: string;
}

export function parse(source: string, options: ParseOptions = {}): SFCFile {
  return new Parser(source, options.filename ?? 'Component.brm').parseFile();
}

class Parser {
  private pos = 0;
  private readonly source: string;
  private readonly fail: Fail;
  private readonly file: SFCFile;
  /** How many `#head` blocks the parser is inside. */
  private heads = 0;

  constructor(source: string, filename: string) {
    this.source = source;
    this.fail = createFail(source, filename);
    this.file = { filename, source, styles: [], blockStyles: [], templates: [], children: [] };
  }

  parseFile(): SFCFile {
    this.file.children = this.parseNodes('file', this.file.templates);
    return this.file;
  }

  // Helpers

  private startsWith(text: string): boolean {
    return this.source.startsWith(text, this.pos);
  }

  private peek(): string | undefined {
    return this.source[this.pos];
  }

  private skipWhitespace(): boolean {
    const start = this.pos;
    while (isWhitespace(this.peek())) {
      this.pos++;
    }
    return this.pos > start;
  }

  /** Skips whitespace and HTML comments. */
  private skipTrivia(): void {
    for (;;) {
      this.skipWhitespace();
      if (!this.startsWith('<!--')) {
        return;
      }
      this.skipHTMLComment();
    }
  }

  private skipHTMLComment(): void {
    const end = this.source.indexOf('-->', this.pos + 4);
    if (end === -1) {
      this.fail('Unterminated comment', this.pos);
    }
    this.pos = end + 3;
  }

  private expect(text: string, message = `Expected "${text}"`): void {
    if (!this.startsWith(text)) {
      this.fail(message, this.pos);
    }
    this.pos += text.length;
  }

  /** Parses the code between `start` and `end` as an expression. */
  private expression(start: number, end: number): Expression {
    const code = this.source.slice(start, end);
    return { start, end, code, ast: parseExpression(code, start, this.fail) };
  }

  /** Reads a bracketed region at the current position. Returns the range inside the brackets. */
  private bracketed(): { start: number; end: number } {
    const open = this.pos;
    this.pos = skipBalanced(this.source, open, this.fail);
    return { start: open + 1, end: this.pos - 1 };
  }

  private isTagStart(name: string): boolean {
    const next = this.source[this.pos + name.length + 1];
    return this.startsWith(`<${name}`) && (isWhitespace(next) || next === '>' || next === '/');
  }

  /** Returns the keyword of a block that starts at the current position. */
  private blockKeyword(keywords: Set<string>): string | undefined {
    if (this.peek() !== '#' || isIdentifierPart(this.source[this.pos - 1])) {
      return undefined;
    }
    const match = /^[a-z]+/.exec(this.source.slice(this.pos + 1, this.pos + 20));
    if (!match || !keywords.has(match[0])) {
      return undefined;
    }
    const keyword = match[0];
    let next = this.pos + 1 + keyword.length;
    if (keyword === 'template') {
      if (!isWhitespace(this.source[next])) {
        return undefined;
      }
      while (isWhitespace(this.source[next])) {
        next++;
      }
      return isIdentifierStart(this.source[next]) ? keyword : undefined;
    }
    while (isWhitespace(this.source[next])) {
      next++;
    }
    const after = this.source[next];
    if (after === '(' || after === '{') {
      return keyword;
    }
    // `#else if` has a keyword after `#else`.
    if (keyword === 'else' && this.source.startsWith('if', next)) {
      return keyword;
    }
    return undefined;
  }

  // Nodes

  private parseNodes(mode: Mode, templates?: TemplateDecl[], styles?: Style[]): Markup[] {
    const nodes: Markup[] = [];
    for (;;) {
      if (this.pos >= this.source.length) {
        if (mode !== 'file') {
          this.fail(
            mode === 'body'
              ? 'Expected "}" to close the block'
              : 'Unexpected end of file, expected a closing tag',
            this.pos,
          );
        }
        return nodes;
      }
      if (mode === 'body' && this.peek() === '}') {
        return nodes;
      }
      if (this.startsWith('</')) {
        if (mode === 'element') {
          return nodes;
        }
        this.fail('Unexpected closing tag', this.pos);
      }
      if (this.startsWith('<!--')) {
        this.skipHTMLComment();
        continue;
      }
      if (this.isTagStart('script') && this.isMarkupScript()) {
        nodes.push(this.parseMarkupScript());
        continue;
      }
      if (this.isTagStart('script')) {
        if (mode !== 'file') {
          this.fail('<script> must be at the top level or at the start of a block', this.pos);
        }
        this.parseTopLevelScript();
        continue;
      }
      if (this.isTagStart('style')) {
        if (mode === 'element') {
          this.fail('<style> must be at the top level of the file or of a block', this.pos);
        }
        const style = this.parseStyle();
        if (styles) {
          styles.push(style);
          this.file.blockStyles.push(style);
        } else {
          this.file.styles.push(style);
        }
        continue;
      }
      if (this.peek() === '<') {
        nodes.push(this.parseTag());
        continue;
      }
      if (this.peek() === '{') {
        const start = this.pos;
        const inner = this.bracketed();
        nodes.push({
          kind: 'insert',
          start,
          end: this.pos,
          expression: this.expression(inner.start, inner.end),
        });
        continue;
      }
      const keyword = this.blockKeyword(BLOCK_KEYWORDS);
      if (keyword === 'template') {
        if (!templates) {
          this.fail('#template must be at the top level or at the start of a block', this.pos);
        }
        templates.push(this.parseTemplate());
        continue;
      }
      if (keyword) {
        nodes.push(this.parseBlock(keyword));
        continue;
      }
      const branch = this.blockKeyword(BRANCH_KEYWORDS);
      if (branch) {
        this.fail(`#${branch} must follow its block`, this.pos);
      }
      this.parseText(nodes, mode);
    }
  }

  private parseText(nodes: Markup[], mode: Mode): void {
    const start = this.pos;
    this.pos++;
    while (this.pos < this.source.length) {
      const char = this.peek();
      if (char === '<' || char === '{' || (char === '}' && mode === 'body')) {
        break;
      }
      if (
        char === '#' &&
        (this.blockKeyword(BLOCK_KEYWORDS) || this.blockKeyword(BRANCH_KEYWORDS))
      ) {
        break;
      }
      this.pos++;
    }
    const value = this.source.slice(start, this.pos);
    // As in JSX, text that is only whitespace across lines is dropped.
    if (value.trim() === '' && value.includes('\n')) {
      return;
    }
    nodes.push({ kind: 'text', start, end: this.pos, value });
  }

  private parseTag(): Markup {
    const start = this.pos;
    if (this.startsWith('<>')) {
      this.pos += 2;
      const children = this.parseNodes('element');
      this.expect('</>');
      return { kind: 'fragment', start, end: this.pos, children };
    }
    if (this.startsWith('<{')) {
      this.pos++;
      const inner = this.bracketed();
      const tag = this.expression(inner.start, inner.end);
      const attributes = this.parseAttributes('dynamic');
      let children: Markup[] = [];
      if (this.startsWith('/>')) {
        this.pos += 2;
      } else {
        this.pos++;
        children = this.parseNodes('element');
        this.expect('</>');
      }
      const node: DynamicTagNode = {
        kind: 'dynamic',
        start,
        end: this.pos,
        tag,
        attributes,
        children,
        keyed: true,
      };
      // A new tag is a new element or component, so the tag is the key of a block around it.
      const block: KeyBlock = {
        kind: 'key',
        start,
        end: this.pos,
        value: this.expression(inner.start, inner.end),
        body: { start, end: this.pos, styles: [], templates: [], children: [node] },
      };
      return block;
    }
    this.pos++;
    const match = /^[A-Za-z][\w.:-]*/.exec(this.source.slice(this.pos, this.pos + 200));
    if (!match) {
      return this.fail('Expected a tag name', this.pos);
    }
    const name = match[0];
    this.pos += name.length;

    if (name === 'window' || name === 'document') {
      const attributes = this.parseAttributes('listener');
      if (!this.startsWith('/>')) {
        this.fail(`<${name}> must end with "/>"`, this.pos);
      }
      this.pos += 2;
      return {
        kind: 'listener',
        start,
        end: this.pos,
        target: name,
        attributes: attributes as EventAttribute[],
      };
    }

    const isComponent = /^[A-Z]/.test(name);
    const attributes = this.parseAttributes(isComponent ? 'component' : 'element');
    let children: Markup[] = [];
    if (this.startsWith('/>')) {
      this.pos += 2;
    } else {
      this.pos++;
      if (isComponent || !VOID_ELEMENTS.has(name)) {
        children = this.parseNodes('element');
        const close = `</${name}`;
        if (!this.startsWith(close)) {
          this.fail(`Expected </${name}>`, this.pos);
        }
        this.pos += close.length;
        this.skipWhitespace();
        this.expect('>', `Expected </${name}>`);
      }
    }
    if (isComponent) {
      return { kind: 'component', start, end: this.pos, name, attributes, children };
    }
    return { kind: 'element', start, end: this.pos, tag: name, attributes, children };
  }

  // Attributes

  private parseAttributes(owner: 'element' | 'component' | 'dynamic' | 'listener'): Attribute[] {
    const attributes: Attribute[] = [];
    for (;;) {
      const separated = this.skipWhitespace();
      if (this.pos >= this.source.length) {
        this.fail('Unexpected end of file, expected ">"', this.pos);
      }
      if (this.peek() === '>' || this.startsWith('/>')) {
        return attributes;
      }
      if (!separated) {
        this.fail('Expected whitespace between attributes', this.pos);
      }
      const attribute = this.parseAttribute(owner);
      if (owner === 'listener' && attribute.kind !== 'event') {
        this.fail('Only event handlers are allowed here', attribute.start);
      }
      attributes.push(attribute);
    }
  }

  /** A handler of an element is written in camel case: `onKeyDown`, not `onKeydown`. */
  private checkEventName(
    name: string,
    owner: 'element' | 'component' | 'dynamic' | 'listener',
    start: number,
  ): void {
    if (owner === 'component' || owner === 'dynamic') {
      return;
    }
    const camel = camelEventName(name);
    if (camel) {
      this.fail(`"${name}" is not an event name. Write "${camel}"`, start);
    }
    const fix = noHandlerFix(name);
    if (fix) {
      this.fail(`"${name}" cannot be a handler. ${fix}`, start);
    }
  }

  private parseAttribute(owner: 'element' | 'component' | 'dynamic' | 'listener'): Attribute {
    const start = this.pos;
    if (this.peek() === '{') {
      const inner = this.bracketed();
      const code = this.source.slice(inner.start, inner.end);
      if (code.startsWith('...')) {
        return {
          kind: 'spread',
          start,
          end: this.pos,
          value: this.expression(inner.start + 3, inner.end),
        };
      }
      const name = code.trim();
      if (readIdentifier(name, 0) !== name) {
        this.fail('Expected a spread or a shorthand attribute', start);
      }
      // `{onClick}` is a handler, the same as `onClick=onClick`, as in Svelte.
      if (/^on[A-Z]/.test(name)) {
        this.checkEventName(name, owner, start);
        return {
          kind: 'event',
          start,
          end: this.pos,
          name,
          event: name.slice(2).toLowerCase(),
          handler: this.expression(inner.start, inner.end),
        };
      }
      return {
        kind: 'value',
        start,
        end: this.pos,
        name,
        value: this.expression(inner.start, inner.end),
      };
    }
    if (this.peek() === '[') {
      const inner = this.bracketed();
      const name = this.expression(inner.start, inner.end);
      let value: Expression | true = true;
      if (this.peek() === '=') {
        this.pos++;
        const parsed = this.parseValue();
        value = typeof parsed === 'string' ? this.stringExpression(parsed) : parsed;
      }
      return { kind: 'computed', start, end: this.pos, name, value };
    }

    const match = /^[A-Za-z_][\w-]*(?::[\w-]+)*/.exec(this.source.slice(this.pos, this.pos + 200));
    if (!match) {
      return this.fail('Expected an attribute name', this.pos);
    }
    const fullName = match[0];
    this.pos += fullName.length;
    const parts = fullName.split(':');

    if (/^on[A-Z]/.test(fullName)) {
      const name = parts[0]!;
      this.checkEventName(name, owner, start);
      // Wrappers of brumate/events are the only way to write a modifier.
      if (parts.length > 1) {
        const rest = parts.slice(1);
        const wrappers: string[] = [];
        let unknown: string | undefined;
        for (const modifier of rest) {
          if (WRAPPERS.has(modifier)) {
            wrappers.push(modifier);
          } else if (modifier !== 'passive') {
            unknown ??= modifier;
          }
        }
        let fix: string;
        if (unknown !== undefined) {
          fix = `${name}=(handler) with the wrappers of brumate/events, since ":${unknown}" is not a modifier`;
        } else if (wrappers.length === 0) {
          fix = `${name}=(handler), since listeners are passive unless a handler prevents`;
        } else {
          let call = 'handler';
          for (const wrapper of wrappers.toReversed()) {
            call = `${wrapper}(${call})`;
          }
          fix = `${name}=(${call}) with ${wrappers.join(' and ')} from brumate/events`;
        }
        this.fail(`Event modifiers in the attribute name were removed. Write ${fix}`, start);
      }
      if (this.peek() !== '=') {
        this.fail('Expected an event handler', this.pos);
      }
      this.pos++;
      const value = this.parseValue();
      if (typeof value === 'string') {
        return this.fail('An event handler must be an expression, not a string', start);
      }
      return {
        kind: 'event',
        start,
        end: this.pos,
        name,
        event: name.slice(2).toLowerCase(),
        handler: value,
      };
    }
    if (parts.length > 2) {
      this.fail('An attribute name can have one ":" namespace', start);
    }

    if ((owner === 'element' || owner === 'dynamic') && fullName === 'ref') {
      const message = 'ref takes $bind, as in ref=$bind(name)';
      this.expect('=', message);
      const valueStart = this.pos;
      const match = /^\$bind\(\s*([\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*)\s*\)/u.exec(
        this.source.slice(this.pos),
      );
      const next = match ? this.source[this.pos + match[0].length] : undefined;
      if (!match || !(next === undefined || isWhitespace(next) || next === '>' || next === '/')) {
        this.fail(message, valueStart);
      }
      const target = match![1]!;
      const targetStart = valueStart + match![0].indexOf(target, 5);
      this.pos = valueStart + match![0].length;
      return {
        kind: 'ref',
        start,
        end: this.pos,
        target,
        targetRange: { start: targetStart, end: targetStart + target.length },
      };
    }

    if (owner === 'element' && fullName === 'prefetch') {
      // The code of the page loads when it starts, so a handler has nothing to load early.
      this.fail('prefetch is removed. The code of the page loads when it starts', start);
    }

    if (this.peek() !== '=') {
      return { kind: 'static', start, end: this.pos, name: fullName, value: true };
    }
    this.pos++;
    const value = this.parseValue();
    if (typeof value === 'string') {
      return { kind: 'static', start, end: this.pos, name: fullName, value };
    }
    return { kind: 'value', start, end: this.pos, name: fullName, value };
  }

  /** Makes an expression for a string value, such as the value of a computed attribute. */
  private stringExpression(value: string): Expression {
    const start = this.pos - value.length - 2;
    return this.expression(start, this.pos);
  }

  /** Parses an attribute value. Returns a string for a quoted value. */
  private parseValue(): string | Expression {
    const start = this.pos;
    const char = this.peek();
    if (char === '"' || char === "'") {
      this.pos = skipString(this.source, start, this.fail);
      return this.source.slice(start + 1, this.pos - 1);
    }
    if (char === '(') {
      const inner = this.bracketed();
      return this.expression(inner.start, inner.end);
    }
    if (char === '{' || char === '[') {
      this.pos = skipBalanced(this.source, start, this.fail);
      return this.expression(start, this.pos);
    }
    if (char === '`') {
      this.pos = skipTemplate(this.source, start, this.fail);
      return this.expression(start, this.pos);
    }
    if (char === '/') {
      this.pos = skipRegExp(this.source, start, this.fail);
      return this.expression(start, this.pos);
    }
    if (char === '<') {
      return this.fail('Markup is not allowed in attribute values. Use a #template.', start);
    }

    while (
      this.peek() === '!' ||
      this.peek() === '-' ||
      this.peek() === '+' ||
      this.peek() === '~'
    ) {
      this.pos++;
    }
    const primary = /^(?:[A-Za-z_$][\w$]*|\d[\w.]*|\.\d[\w]*)/.exec(
      this.source.slice(this.pos, this.pos + 200),
    );
    if (!primary) {
      return this.fail('Expected an attribute value', start);
    }
    this.pos += primary[0].length;
    for (;;) {
      if (this.startsWith('?.') && isIdentifierStart(this.source[this.pos + 2])) {
        this.pos += 2;
        this.pos += readIdentifier(this.source, this.pos).length;
      } else if (this.peek() === '.' && isIdentifierStart(this.source[this.pos + 1])) {
        this.pos++;
        this.pos += readIdentifier(this.source, this.pos).length;
      } else if (this.peek() === '(' || this.peek() === '[') {
        this.pos = skipBalanced(this.source, this.pos, this.fail);
      } else if (this.peek() === '!') {
        this.pos++;
      } else {
        break;
      }
    }
    if (
      !(
        this.pos >= this.source.length ||
        isWhitespace(this.peek()) ||
        this.peek() === '>' ||
        this.peek() === '/'
      )
    ) {
      this.fail('Wrap this attribute value in parentheses', start);
    }
    return this.expression(start, this.pos);
  }

  // Scripts and styles

  /** Reads the attributes of a `<script>` or `<style>` tag. */
  private parseBlockTag(name: string): {
    attributes: Record<string, string | true>;
    contentStart: number;
  } {
    this.pos += name.length + 1;
    const attributes: Record<string, string | true> = {};
    for (;;) {
      this.skipWhitespace();
      if (this.peek() === '>') {
        this.pos++;
        return { attributes, contentStart: this.pos };
      }
      const attribute = /^[A-Za-z][\w-]*/.exec(this.source.slice(this.pos, this.pos + 100));
      if (!attribute) {
        return this.fail(`Expected ">" to end <${name}>`, this.pos);
      }
      this.pos += attribute[0].length;
      if (this.peek() === '=') {
        this.pos++;
        const valueStart = this.pos;
        if (this.peek() !== '"' && this.peek() !== "'") {
          this.fail('Expected a quoted value', this.pos);
        }
        this.pos = skipString(this.source, valueStart, this.fail);
        attributes[attribute[0]] = this.source.slice(valueStart + 1, this.pos - 1);
      } else {
        attributes[attribute[0]] = true;
      }
    }
  }

  private readBlockContent(name: string, contentStart: number): { contentEnd: number } {
    const close = `</${name}>`;
    const contentEnd = this.source.indexOf(close, contentStart);
    if (contentEnd === -1) {
      this.fail(`Expected ${close}`, contentStart);
    }
    this.pos = contentEnd + close.length;
    return { contentEnd };
  }

  private parseScriptBlock(): { script: Script; attributes: Record<string, string | true> } {
    const start = this.pos;
    const { attributes, contentStart } = this.parseBlockTag('script');
    const { contentEnd } = this.readBlockContent('script', contentStart);
    const program = parseScript(
      this.source.slice(contentStart, contentEnd),
      contentStart,
      this.fail,
    );
    return { script: { start, end: this.pos, program }, attributes };
  }

  /** True for a `<script>` with `src` or `inline`, which is markup and not the script of a component. */
  private isMarkupScript(): boolean {
    const tag = MARKUP_SCRIPT.exec(this.source.slice(this.pos, this.pos + 2000));
    return tag !== null && MARKUP_SCRIPT_MARK.test(tag[1]!);
  }

  /** Parses a `<script src>` or `<script inline>` in markup. */
  private parseMarkupScript(): ElementNode {
    const start = this.pos;
    this.pos += '<script'.length;
    const close = '</script>';
    const attributes = this.parseAttributes('element');
    if (this.startsWith('/>')) {
      this.fail(`Expected ${close}`, this.pos);
    }
    this.pos++;
    const contentStart = this.pos;
    const contentEnd = this.source.indexOf(close, contentStart);
    if (contentEnd === -1) {
      this.fail(`Expected ${close}`, contentStart);
    }
    this.pos = contentEnd + close.length;
    const text = this.source.slice(contentStart, contentEnd);

    let src = false;
    let inline = false;
    let rerun = false;
    let trigger: ScriptTrigger | undefined;
    for (const attribute of attributes) {
      if (
        attribute.kind === 'spread' ||
        attribute.kind === 'computed' ||
        attribute.kind === 'ref'
      ) {
        continue;
      }
      if (attribute.name === 'src') {
        src = true;
      } else if (attribute.name === 'inline') {
        inline = true;
      } else if (attribute.name === 'data-rerun') {
        rerun = true;
      } else if (attribute.name === 'trigger') {
        if (
          attribute.kind !== 'static' ||
          typeof attribute.value !== 'string' ||
          !SCRIPT_TRIGGERS.has(attribute.value)
        ) {
          this.fail(
            'The trigger of a <script> is a plain string: idle, visible, interaction or load',
            attribute.start,
          );
        }
        trigger = attribute.value as ScriptTrigger;
      }
    }
    if (src && inline) {
      this.fail('A <script> with src is not inline. Give it src or inline, not both', start);
    }
    if (src && text.trim() !== '') {
      this.fail('A <script> with src has no code inside. Write the code in <script inline>', start);
    }
    if (trigger === 'visible' && this.heads > 0) {
      this.fail(
        'A script in #head cannot wait to be visible, since no element follows it. Use idle or interaction',
        start,
      );
    }
    if (trigger && rerun) {
      this.fail(
        'A script with a trigger runs once per page, so data-rerun does not apply. Remove one of them',
        start,
      );
    }
    return {
      kind: 'element',
      start,
      end: this.pos,
      tag: 'script',
      attributes,
      children: inline ? [{ kind: 'text', start: contentStart, end: contentEnd, value: text }] : [],
      script: { trigger, inline, head: this.heads > 0 },
    };
  }

  private parseTopLevelScript(): void {
    const start = this.pos;
    const { script, attributes } = this.parseScriptBlock();
    for (const name of Object.keys(attributes)) {
      if (name !== 'module' && name !== 'generics' && name !== 'lang') {
        this.fail(`Unknown <script> attribute "${name}"`, start);
      }
    }
    if (attributes.module) {
      if (this.file.moduleScript) {
        this.fail('A file can have one <script module>', start);
      }
      this.file.moduleScript = script;
      return;
    }
    if (this.file.instanceScript) {
      this.fail('A file can have one <script>', start);
    }
    this.file.instanceScript = script;
    if (typeof attributes.generics === 'string') {
      this.file.generics = attributes.generics;
    }
  }

  private parseStyle(): Style {
    const start = this.pos;
    const { attributes, contentStart } = this.parseBlockTag('style');
    const { contentEnd } = this.readBlockContent('style', contentStart);
    for (const name of Object.keys(attributes)) {
      if (name !== 'lang' && name !== 'global') {
        this.fail(`Unknown <style> attribute "${name}"`, start);
      }
    }
    if (attributes.global !== undefined && attributes.global !== true) {
      this.fail('global takes no value, as in <style global>', start);
    }
    const lang = attributes.lang ?? 'css';
    if (lang !== 'css' && lang !== 'scss' && lang !== 'less') {
      return this.fail('lang must be "css", "scss" or "less"', start);
    }
    const variables: Expression[] = [];
    let i = contentStart;
    while (i < contentEnd) {
      const end = skipComment(this.source, i, this.fail);
      if (end !== i) {
        i = end;
      } else if (this.source.startsWith('${', i)) {
        const close = skipBalanced(this.source, i + 1, this.fail);
        variables.push(this.expression(i + 2, close - 1));
        i = close;
      } else {
        i++;
      }
    }
    return {
      start,
      end: this.pos,
      lang,
      global: attributes.global === true,
      content: this.source.slice(contentStart, contentEnd),
      variables,
    };
  }

  // Blocks

  /** Parses `( … )` at the current position, after optional whitespace. */
  /**
   * `#reveal ('sequential', collapsed) { … }`: an order as a string, and
   * `collapsed`, both optional. The body is the children of a fragment.
   */
  private parseReveal(start: number): FragmentNode {
    const header = this.parseHeader('reveal', false);
    const reveal: Reveal = { order: 'sequential', collapsed: false };
    if (header) {
      const code = this.source.slice(header.start, header.end);
      let offset = header.start;
      for (const part of code.split(',')) {
        const word = part.trim();
        const string = /^(['"])(sequential|backwards|together|natural)\1$/.exec(word);
        if (string) {
          reveal.order = string[2] as RevealOrder;
        } else if (word === 'collapsed') {
          reveal.collapsed = true;
        } else {
          this.fail(
            "#reveal takes an order, 'sequential', 'backwards', 'together' or 'natural', and collapsed, such as #reveal ('sequential', collapsed)",
            offset + part.length - part.trimStart().length,
          );
        }
        offset += part.length + 1;
      }
    }
    if (reveal.collapsed && reveal.order !== 'sequential') {
      this.fail(
        `collapsed shows the fallback of the next body to show, so it needs the order 'sequential', not '${reveal.order}'`,
        header!.start,
      );
    }
    const body = this.parseBody('reveal');
    if (body.script) {
      this.fail('#reveal has no script of its own', body.script.start);
    }
    if (body.styles.length > 0) {
      this.fail('#reveal has no style of its own', body.styles[0]!.start);
    }
    return { kind: 'fragment', start, end: this.pos, children: body.children, reveal };
  }

  private parseHeader(
    keyword: string,
    required: boolean,
  ): { start: number; end: number } | undefined {
    this.skipWhitespace();
    if (this.peek() !== '(') {
      if (required) {
        this.fail(`Expected "(" after #${keyword}`, this.pos);
      }
      return undefined;
    }
    const inner = this.bracketed();
    if (this.source.slice(inner.start, inner.end).trim() === '') {
      this.fail(`Expected an expression after #${keyword}`, inner.start);
    }
    return inner;
  }

  private parseBody(keyword: string): Body {
    this.skipWhitespace();
    if (this.peek() !== '{') {
      this.fail(`Expected "{" after #${keyword}`, this.pos);
    }
    const start = this.pos;
    this.pos++;
    this.skipTrivia();
    let script: Script | undefined;
    if (this.isTagStart('script') && !this.isMarkupScript()) {
      const scriptStart = this.pos;
      const parsed = this.parseScriptBlock();
      if (Object.keys(parsed.attributes).length > 0) {
        this.fail('The script of a block takes no attributes', scriptStart);
      }
      script = parsed.script;
    }
    const templates: TemplateDecl[] = [];
    const styles: Style[] = [];
    const children = this.parseNodes('body', templates, styles);
    this.pos++;
    return { start, end: this.pos, script, styles, templates, children };
  }

  /** Consumes `#keyword` if it comes next, after whitespace and comments. */
  private parseBranch(keyword: string): boolean {
    const saved = this.pos;
    this.skipTrivia();
    if (this.blockKeyword(BRANCH_KEYWORDS) === keyword) {
      this.pos += keyword.length + 1;
      return true;
    }
    this.pos = saved;
    return false;
  }

  private parseBlock(keyword: string): Block | FragmentNode {
    const start = this.pos;
    this.pos += keyword.length + 1;
    switch (keyword) {
      case 'if': {
        const branches: Branch[] = [];
        let header = this.parseHeader('if', true)!;
        branches.push({
          condition: this.expression(header.start, header.end),
          body: this.parseBody('if'),
        });
        let fallback: Body | undefined;
        while (this.parseBranch('else')) {
          this.skipWhitespace();
          if (this.startsWith('if') && !isIdentifierPart(this.source[this.pos + 2])) {
            this.pos += 2;
            header = this.parseHeader('else if', true)!;
            branches.push({
              condition: this.expression(header.start, header.end),
              body: this.parseBody('else if'),
            });
          } else {
            fallback = this.parseBody('else');
            break;
          }
        }
        return { kind: 'if', start, end: this.pos, branches, fallback };
      }
      case 'for':
        return this.parseFor(start);
      case 'repeat': {
        const header = this.parseHeader('repeat', true)!;
        const code = this.source.slice(header.start, header.end);
        const of = findTopLevel(code, 'of', this.fail);
        let index: oxc.BindingIdentifier | undefined;
        let countStart = header.start;
        if (of !== -1) {
          index = this.parseIdentifier(
            header.start,
            header.start + of,
            'Expected "index of count" after #repeat',
          );
          countStart = header.start + of + 2;
        }
        const count = this.expression(countStart, header.end);
        const body = this.parseBody('repeat');
        const fallback = this.parseBranch('else') ? this.parseBody('else') : undefined;
        return { kind: 'repeat', start, end: this.pos, index, count, body, fallback };
      }
      case 'switch':
        return this.parseSwitch(start);
      case 'key': {
        const header = this.parseHeader('key', true)!;
        const value = this.expression(header.start, header.end);
        // The body before `end`, which reads the position after it.
        const body = this.parseBody('key');
        return { kind: 'key', start, end: this.pos, value, body };
      }
      case 'try': {
        const body = this.parseBody('try');
        if (!this.parseBranch('catch')) {
          this.fail('#try needs a #catch block', this.pos);
        }
        const header = this.parseHeader('catch', false);
        let error: oxc.BindingIdentifier | undefined;
        let reset: oxc.BindingIdentifier | undefined;
        if (header) {
          const code = this.source.slice(header.start, header.end);
          const comma = findTopLevel(code, ',', this.fail);
          const errorEnd = comma === -1 ? header.end : header.start + comma;
          error = this.parseIdentifier(
            header.start,
            errorEnd,
            'Expected "(error, reset)" after #catch',
          );
          if (comma !== -1) {
            reset = this.parseIdentifier(
              errorEnd + 1,
              header.end,
              'Expected "(error, reset)" after #catch',
            );
          }
        }
        const fallback = this.parseBody('catch');
        return { kind: 'try', start, end: this.pos, body, error, reset, fallback };
      }
      case 'loading': {
        const header = this.parseHeader('loading', false);
        const on = header ? this.expression(header.start, header.end) : undefined;
        const body = this.parseBody('loading');
        const fallback = this.parseBranch('else') ? this.parseBody('else') : undefined;
        return { kind: 'loading', start, end: this.pos, on, body, fallback };
      }
      case 'head': {
        this.heads++;
        const body = this.parseBody('head');
        this.heads--;
        return { kind: 'head', start, end: this.pos, body };
      }
      case 'reveal':
        return this.parseReveal(start);
      case 'portal': {
        const header = this.parseHeader('portal', false);
        const target = header ? this.expression(header.start, header.end) : undefined;
        const body = this.parseBody('portal');
        return { kind: 'portal', start, end: this.pos, target, body };
      }
      case 'client':
      case 'defer': {
        const header = this.parseHeader(keyword, false);
        let trigger: ClientTrigger = 'visible';
        if (header) {
          const code = this.source.slice(header.start, header.end).trim();
          const value = code.slice(1, -1);
          if (!/^(['"]).*\1$/.test(code) || !CLIENT_TRIGGERS.has(value)) {
            this.fail(
              `The trigger of #${keyword} must be "visible", "idle" or "load"`,
              header.start,
            );
          }
          trigger = value as ClientTrigger;
        }
        const body = this.parseBody(keyword);
        const fallback = this.parseBranch('else') ? this.parseBody('else') : undefined;
        return { kind: keyword, start, end: this.pos, trigger, body, fallback };
      }
      case 'offscreen': {
        const header = this.parseHeader('offscreen', true)!;
        const visible = this.expression(header.start, header.end);
        const body = this.parseBody('offscreen');
        return { kind: 'offscreen', start, end: this.pos, visible, body };
      }
      default:
        return this.fail(`Unknown block #${keyword}`, start);
    }
  }

  private parseIdentifier(start: number, end: number, message: string): oxc.BindingIdentifier {
    const pattern = parsePattern(this.source.slice(start, end), start, this.fail);
    if (pattern.type !== 'Identifier') {
      return this.fail(message, start);
    }
    return pattern;
  }

  private parseFor(start: number): Block {
    const header = this.parseHeader('for', true)!;
    const code = this.source.slice(header.start, header.end);
    const message = 'Expected "item of list" or "item, index of list" after #for';
    const of = findTopLevel(code, 'of', this.fail);
    if (of === -1) {
      this.fail(message, header.start);
    }
    const left = code.slice(0, of);
    const comma = findTopLevel(left, ',', this.fail);
    const itemEnd = comma === -1 ? header.start + of : header.start + comma;
    const item = parsePattern(this.source.slice(header.start, itemEnd), header.start, this.fail);
    let index: oxc.BindingIdentifier | undefined;
    if (comma !== -1) {
      index = this.parseIdentifier(itemEnd + 1, header.start + of, message);
    }

    const listStart = header.start + of + 2;
    const by = findTopLevel(this.source.slice(listStart, header.end), 'by', this.fail);
    const listEnd = by === -1 ? header.end : listStart + by;
    const list = this.expression(listStart, listEnd);
    let key: Expression | 'index' | undefined;
    if (by !== -1) {
      const keyStart = listEnd + 2;
      const keyCode = this.source.slice(keyStart, header.end).trim();
      key =
        keyCode === 'index' || keyCode === index?.name
          ? 'index'
          : this.expression(keyStart, header.end);
    }
    const window = this.parseWindow();
    const body = this.parseBody('for');
    const fallback = this.parseBranch('else') ? this.parseBody('else') : undefined;
    return { kind: 'for', start, end: this.pos, item, index, list, key, window, body, fallback };
  }

  /** `window(height)` or `window(height, count)` after the header of a `#for`. */
  private parseWindow(): ForBlock['window'] {
    this.skipWhitespace();
    if (
      !this.source.startsWith('window', this.pos) ||
      /[\w$]/.test(this.source[this.pos + 6] ?? '')
    ) {
      return undefined;
    }
    const at = this.pos;
    this.pos += 'window'.length;
    const inner = this.parseHeader('window', true)!;
    const code = this.source.slice(inner.start, inner.end);
    const comma = findTopLevel(code, ',', this.fail);
    if (code.trim() === '') {
      this.fail('Expected the height of an item in window(height)', at);
    }
    const height = this.expression(inner.start, comma === -1 ? inner.end : inner.start + comma);
    const count = comma === -1 ? undefined : this.expression(inner.start + comma + 1, inner.end);
    return { height, count };
  }

  private parseSwitch(start: number): Block {
    this.skipWhitespace();
    this.expect('{', 'Expected "{" after #switch');
    const cases: Branch[] = [];
    let fallback: Body | undefined;
    for (;;) {
      this.skipTrivia();
      if (this.peek() === '}') {
        this.pos++;
        return { kind: 'switch', start, end: this.pos, cases, fallback };
      }
      const keyword = this.blockKeyword(BRANCH_KEYWORDS);
      if (keyword !== 'case' && keyword !== 'default') {
        return this.fail('Only #case and #default are allowed in #switch', this.pos);
      }
      if (fallback) {
        this.fail('#default must be the last branch of #switch', this.pos);
      }
      this.pos += keyword.length + 1;
      if (keyword === 'case') {
        const header = this.parseHeader('case', true)!;
        cases.push({
          condition: this.expression(header.start, header.end),
          body: this.parseBody('case'),
        });
      } else {
        fallback = this.parseBody('default');
      }
    }
  }

  private parseTemplate(): TemplateDecl {
    const start = this.pos;
    this.pos += '#template'.length;
    this.skipWhitespace();
    const nameStart = this.pos;
    const name = readIdentifier(this.source, this.pos);
    this.pos += name.length;
    this.skipWhitespace();
    if (this.peek() !== '(') {
      this.fail('Expected "(" after the name of the template', this.pos);
    }
    const inner = this.bracketed();
    const params = parseParameters(
      this.source.slice(inner.start, inner.end),
      inner.start,
      this.fail,
    );
    const body = this.parseBody('template');
    return {
      kind: 'template',
      start,
      end: this.pos,
      name,
      nameRange: { start: nameStart, end: nameStart + name.length },
      params,
      body,
    };
  }
}
