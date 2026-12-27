/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import * as fc from 'fast-check';
import { toJSON } from 'seroval';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, handleRoute } from '../../../src/runtime/server.ts';
import type { ServerErrorInfo } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { NONCE, SECRET, STACK, failureArbitrary, isAnswer, makeError, secrets } from './shapes.ts';
import type { Shape } from './shapes.ts';

// REQ-04. Oracle: website/docs/reference-security.md "Errors" and docs/decisions.md: "A
// `ServerError` sends its message and status to the browser. Any other error is logged on the server.
// The browser gets status 500 and the message 'The server function failed'. Stack traces are never
// sent. A route error renders `_error.brm` with the same rules."

const seen: [unknown, ServerErrorInfo][] = [];
function onError(error: unknown, info: ServerErrorInfo): void {
  seen.push([error, info]);
}

afterEach(() => {
  seen.length = 0;
  vi.restoreAllMocks();
});

describe('request: error answers (REQ-04)', () => {
  it('sends the message and status of a ServerError and hides every other error, in a call', async () => {
    // Checks: reference-security.md "Errors", first and second bullets; the hook gets only the
    // errors that are not a ServerError (decisions.md, server-on-error).
    await assertProperty(failureArbitrary, async (failure) => {
      seen.length = 0;
      const error = makeError(failure);
      const response = await handleRequest(
        {
          fail() {
            throw error;
          },
        },
        new Request('http://localhost/_brumate/fail', {
          method: 'POST',
          body: JSON.stringify(toJSON([])),
        }),
        '/_brumate',
        { onError },
      );
      const text = await response!.text();
      if (isAnswer(failure)) {
        expect(response!.status).toBe(failure.status);
        expect(JSON.parse(text)).toEqual({ error: failure.secret });
        expect(seen).toHaveLength(0);
        return;
      }
      expect(response!.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ error: 'The server function failed' });
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(STACK);
      expect(text).not.toContain(NONCE);
      expect(seen).toHaveLength(1);
      expect(seen[0]![0]).toBe(error);
    });
  });

  it('answers a form post with plain text by the same rules', async () => {
    // Checks: reference-security.md "Errors"; a form post answers with a short text page.
    await assertProperty(failureArbitrary, async (failure) => {
      seen.length = 0;
      const response = await handleRequest(
        {
          fail() {
            throw makeError(failure);
          },
        },
        new Request('http://localhost/_brumate/fail', {
          method: 'POST',
          body: new URLSearchParams({ a: 'b' }),
        }),
        '/_brumate',
        { onError },
      );
      const text = await response!.text();
      if (isAnswer(failure)) {
        expect(response!.status).toBe(failure.status);
        expect(text).toBe(failure.secret);
      } else {
        expect(response!.status).toBe(500);
        expect(text).toBe('The server function failed');
      }
    });
  });

  it('never sends a stack trace for a promise that fails in the result of a call', async () => {
    // Checks: reference-security.md "Errors", "Stack traces are never sent".
    await assertProperty(
      fc.record({ secret: secrets, shape: fc.constantFrom<Shape>('error', 'custom-stack') }),
      async ({ secret, shape }) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const response = await handleRequest(
          {
            fail() {
              const promise = Promise.reject(makeError({ shape, secret, status: 500 }));
              promise.catch(() => {});
              return { promise };
            },
          },
          new Request('http://localhost/_brumate/fail', {
            method: 'POST',
            body: JSON.stringify(toJSON([])),
          }),
          '/_brumate',
          { onError },
        );
        const text = await response!.text();
        expect(text).not.toContain(STACK);
        expect(text).not.toContain('node_modules');
      },
    );
  });

  it('renders the error page of a route with the status of a ServerError or 500, and no hidden message', async () => {
    // Checks: reference-security.md "A route error renders `_error.brm` with the same rules".
    await assertProperty(failureArbitrary, async (failure) => {
      seen.length = 0;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const error = makeError(failure);
      const tree = {
        page: async () => ({
          default: Object.assign(
            async () => {
              throw error;
            },
            { brumateId: 'Page_property_error' },
          ),
        }),
        error: async () => ({
          default: Object.assign(
            async (props: { error: { message: string; status: number } }) =>
              `<p>${props.error.status}|${props.error.message}</p>`,
            { brumateId: 'Error_property_error' },
          ),
        }),
      };
      const response = await handleRoute(tree as never, new Request('http://localhost/'), {
        onError,
      });
      const text = await response!.text();
      if (isAnswer(failure)) {
        expect(response!.status).toBe(failure.status);
        expect(text).toContain(`${failure.status}|${failure.secret}`);
        return;
      }
      expect(response!.status).toBe(500);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(STACK);
      expect(text).not.toContain(NONCE);
    });
  });
});
