/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { compile } from '../../../src/index.ts';
import { ServerError } from '../../../src/runtime/request.ts';
import { caught, render } from '../../../src/runtime/server.ts';
import type { Component, Context } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { NONCE, SECRET, STACK, failureArbitrary, isAnswer, makeError } from './shapes.ts';
import type { Failure } from './shapes.ts';

// REQ-04, the part of `safeError` and `caught`. Oracle: website/docs/reference-security.md "Errors"
// ("Errors that are sent as values, such as in a memo, keep their name and message only. Stack
// traces are never sent"), website/docs/effects.md line 425 ("In production, a memo that fails on
// the server and holds its error in the browser carries the message of a `ServerError`, or 'The page
// could not compute a value'. The real error shows in development only, with its name, message and
// `cause`. A stack is never sent.") and the doc comment of `caught` in runtime/server.ts.

const source = `<script module>
  let thrown: unknown;

  export function setThrown(error: unknown): void {
    thrown = error;
  }

  export function fail(): string {
    throw thrown;
  }
</script>

<script>
  import { $memo, $signal } from 'brumate/signals';

  let seen = $signal('none');
  const held = $memo((() => fail())());
</script>

#try {
  <p class="read">{fail()}</p>
} #catch (error) {
  <p class="caught">{String(error)}</p>
}

#try {
  <button class="memo" onClick=(() => {
    seen = String(held);
  })>{seen}</button>
} #catch (error) {
  <p class="held">{String(error)}</p>
}
`;

const root = resolve(import.meta.dirname, '../../.output/property');
let dir: string;
let setThrown: (error: unknown) => void;
let Page: Component<Record<string, never>>;

beforeAll(async () => {
  mkdirSync(root, { recursive: true });
  dir = mkdtempSync(join(root, 'request-'));
  const compiled = compile(source, {
    filename: 'Errors.brm',
    path: join(dir, 'Errors.brm'),
  });
  writeFileSync(join(dir, 'Errors.brm.ts'), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
  const module = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'Errors.brm.ts')).href);
  setThrown = module.setThrown;
  Page = module.default;
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The text of a render: the HTML and the state records. */
async function renderPage(
  failure: Failure,
  dev: boolean,
  nonce?: string,
): Promise<{ html: string; state: string }> {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  setThrown(makeError(failure));
  return render(Page, {}, { dev, nonce });
}

/** Failures whose secret has no character that HTML or the state record escapes. */
const plainFailures = failureArbitrary.map((failure) => ({
  ...failure,
  secret: failure.secret.replaceAll(/[<>&"]/g, 'x'),
}));

describe('request: errors of a page in production (REQ-04)', () => {
  it('shows a ServerError message and hides any other error in the HTML and the state', async () => {
    // Checks: reference-security.md "Errors", effects.md line 425: the page carries the message of a
    // `ServerError` or the generic message, never the message of another error, its cause, a nonce
    // that the message holds, or a stack.
    await assertProperty(plainFailures, async (failure) => {
      const { html, state } = await renderPage(failure, false, 'N0NCE-VALUE');
      const text = html + state;
      expect(text).not.toContain(STACK);
      expect(text).not.toContain(NONCE);
      if (isAnswer(failure)) {
        expect(text).toContain(failure.secret);
        return;
      }
      expect(text).not.toContain(SECRET);
      expect(html).toContain('The page could not render this part');
      expect(state).toContain('The page could not compute a value');
    });
  });

  it('keeps the generic message when the caught value is read with caught()', async () => {
    // Checks: the doc comment of `caught`: "In production it is a plain `Error` with the message of a
    // `ServerError`, or a generic message".
    await assertProperty(failureArbitrary, async (failure) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const ctx = { isDev: () => false, requestEvent: () => undefined, errorSink: () => undefined };
      const value = caught(makeError(failure), ctx as unknown as Context) as Error;
      expect(value).toBeInstanceOf(Error);
      expect(value.stack).toBe('');
      if (isAnswer(failure)) {
        expect(value.message).toBe(failure.secret);
      } else {
        expect(value.message).toBe('The page could not render this part');
        expect(value.message).not.toContain(SECRET);
      }
    });
  });
});

describe('request: errors of a page in development (REQ-04)', () => {
  it('shows the real error with its message and cause, and never a stack', async () => {
    // Checks: effects.md line 425, "The real error shows in development only, with its name,
    // message and `cause`. A stack is never sent."
    await assertProperty(plainFailures, async (failure) => {
      const { html, state } = await renderPage(failure, true);
      expect(html + state).not.toContain(STACK);
      // An object that is not an error is turned into an error of its text, so it shows no field.
      if (!['null', 'object', 'throwing-getters'].includes(failure.shape)) {
        expect(html + state).toContain(SECRET);
      }
    });
  });

  it('keeps a ServerError a ServerError by its message', async () => {
    // Checks: a ServerError is chosen by the app, so dev and production show the same message.
    const failure: Failure = { shape: 'server-error', secret: `${SECRET}:x`, status: 418 };
    for (const dev of [false, true]) {
      // oxlint-disable-next-line no-await-in-loop -- Two renders of one page, one after the other.
      const { html } = await renderPage(failure, dev);
      expect(html).toContain(`${SECRET}:x`);
    }
    expect(new ServerError('a')).toBeInstanceOf(Error);
  });
});
