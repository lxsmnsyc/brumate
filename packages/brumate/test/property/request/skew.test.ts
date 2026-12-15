/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import * as fc from 'fast-check';
import { toJSON } from 'seroval';
import { describe, expect, it } from 'vitest';
import { handleRequest, handleRoute } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';

// REQ-03. Oracle: website/docs/deploying.md "Skew protection", website/docs/server-protocol.md
// line 81 and docs/decisions.md line 53.

const builds = ['b1', 'b2', 'b3'];
const referers = [
  undefined,
  'http://localhost/cart?x=1',
  'http://localhost/a/b',
  'https://other.test/page',
  'not a url',
];

type Channel = 'header' | 'query' | 'both' | 'none';
type Kind = 'json' | 'form' | 'form-result';

interface Case {
  exists: boolean;
  server: string | undefined;
  sent: string | undefined;
  /** The build in the query when the channel is `both`, next to `sent` in the header. */
  other: string;
  channel: Channel;
  kind: Kind;
  referer: string | undefined;
}

const caseArbitrary: fc.Arbitrary<Case> = fc.record({
  exists: fc.boolean(),
  server: fc.option(fc.constantFrom(...builds), { nil: undefined }),
  sent: fc.option(fc.constantFrom(...builds), { nil: undefined }),
  other: fc.constantFrom(...builds),
  channel: fc.constantFrom<Channel>('header', 'query', 'both', 'none'),
  kind: fc.constantFrom<Kind>('json', 'form', 'form-result'),
  referer: fc.constantFrom(...referers),
});

function makeRequest(input: Case): Request {
  const url = new URL('http://localhost/_brumate/greet');
  const headers = new Headers();
  if (input.sent !== undefined && (input.channel === 'header' || input.channel === 'both')) {
    headers.set('x-brumate-build', input.sent);
  }
  if (input.sent !== undefined && input.channel === 'query') {
    url.searchParams.set('__build', input.sent);
  }
  if (input.sent !== undefined && input.channel === 'both') {
    url.searchParams.set('__build', input.other);
  }
  if (input.referer !== undefined) {
    headers.set('referer', input.referer);
  }
  let body: string;
  if (input.kind === 'json') {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(toJSON(['Ada']));
  } else {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    if (input.kind === 'form-result') {
      headers.set('x-brumate-result', '1');
    }
    body = 'name=Ada';
  }
  return new Request(url, { method: 'POST', headers, body });
}

/**
 * Whether the page of the request is of another build. The docs name the header for calls and the
 * query for forms, and are silent on a request that has both with different values, so that case
 * is `either` unless both values agree.
 */
function isSkewed(input: Case): boolean | 'either' {
  if (input.server === undefined || input.channel === 'none' || input.sent === undefined) {
    return false;
  }
  const values = input.channel === 'both' ? [input.sent, input.other] : [input.sent];
  const differs = values.map((value) => value !== input.server);
  if (differs.every(Boolean)) {
    return true;
  }
  return differs.some(Boolean) ? 'either' : false;
}

/** The location of a form that goes back: its page on the same site, or `/`. */
function backLocation(referer: string | undefined): string {
  if (referer === 'http://localhost/cart?x=1') {
    return '/cart?x=1';
  }
  if (referer === 'http://localhost/a/b') {
    return '/a/b';
  }
  return '/';
}

describe('request: skew protection (REQ-03)', () => {
  it('answers a call to a function that is gone by the build of the page', async () => {
    // Checks: deploying.md, "A call to a function that is gone answers 409 with the build of the
    // server" and "A post from another build to a function that is gone answers 303 to its page, from
    // Referer, or to `/` when the page is on another site"; no skew answers 404.
    await assertProperty(caseArbitrary, async (input) => {
      let runs = 0;
      const functions: Record<string, (...args: unknown[]) => unknown> = {};
      if (input.exists) {
        functions.greet = () => {
          runs++;
          return 'hi';
        };
      }
      const response = await handleRequest(functions, makeRequest(input), '/_brumate', {
        build: input.server,
      });
      expect(response).toBeDefined();
      if (input.exists) {
        // A function that still exists runs, whatever the build.
        expect(runs).toBe(1);
        expect(response!.status).not.toBe(409);
        expect(response!.status).not.toBe(404);
        return;
      }
      expect(runs).toBe(0);
      const skewed = isSkewed(input);
      if (skewed === 'either') {
        // One value is the build of the server and the other is not: the answer is 404, 303 or 409.
        expect([404, 303, 409]).toContain(response!.status);
        return;
      }
      if (!skewed) {
        expect(response!.status).toBe(404);
        return;
      }
      if (input.kind === 'form') {
        expect(response!.status).toBe(303);
        expect(response!.headers.get('location')).toBe(backLocation(input.referer));
        return;
      }
      expect(response!.status).toBe(409);
      expect(response!.headers.get('x-brumate-build')).toBe(input.server);
      expect(await response!.json()).toEqual({ error: 'The site changed. Load the page again' });
    });
  });

  it('answers a post to the prefix with the build of the server', async () => {
    // Checks: server-protocol.md, "A post to `<prefix>/`, with no ID, answers 204 with the build of
    // the server in `x-brumate-build`" when the server knows it.
    await assertProperty(
      fc.tuple(
        fc.option(fc.constantFrom(...builds), { nil: undefined }),
        fc.constantFrom(...builds),
      ),
      async ([server, sent]) => {
        const response = await handleRequest(
          {},
          new Request('http://localhost/_brumate/', {
            method: 'POST',
            headers: { 'x-brumate-build': sent },
          }),
          '/_brumate',
          { build: server },
        );
        expect(response!.status).toBe(204);
        expect(response!.headers.get('x-brumate-build')).toBe(server ?? null);
      },
    );
  });

  it('never answers 409 or 303 for a server that has no build', async () => {
    // Checks: deploying.md, the ID exists only when the build wrote it; without one nothing can differ.
    await assertProperty(caseArbitrary, async (input) => {
      const response = await handleRequest(
        {},
        makeRequest({ ...input, exists: false }),
        '/_brumate',
        {},
      );
      expect(response!.status).toBe(404);
    });
  });
});

const routes = { page: async () => ({ default: async () => '<p>Hi</p>' }) };

describe('request: skew on pages (REQ-03)', () => {
  it('answers a #defer body request of another build with the skew answer', async () => {
    // Checks: decisions.md line 53, "calls and `#defer` requests send it"; a body of another build
    // has other boundaries, so it is never rendered.
    await assertProperty(
      fc.tuple(fc.constantFrom(...builds), fc.constantFrom(...builds)),
      async ([server, sent]) => {
        const response = await handleRoute(
          routes as never,
          new Request('http://localhost/', {
            headers: { 'x-brumate-defer': '1 0:1', 'x-brumate-build': sent },
          }),
          { build: server },
        );
        if (sent === server) {
          expect(response?.status).not.toBe(409);
        } else {
          expect(response!.status).toBe(409);
          expect(response!.headers.get('x-brumate-build')).toBe(server);
        }
      },
    );
  });

  it('sends a form post to an action that is gone back to its page when the build differs', async () => {
    // Checks: deploying.md, "A post from another build to a function that is gone answers 303 to its
    // page, from Referer, or to `/`"; the same build answers 404.
    await assertProperty(
      fc.tuple(
        fc.constantFrom(...builds),
        fc.option(fc.constantFrom(...builds), { nil: undefined }),
        fc.constantFrom(...referers),
      ),
      async ([server, sent, referer]) => {
        const url = new URL('http://localhost/?__action=gone');
        if (sent !== undefined) {
          url.searchParams.set('__build', sent);
        }
        const response = await handleRoute(
          routes as never,
          new Request(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              ...(referer === undefined ? {} : { referer }),
            },
            body: 'a=1',
          }),
          { build: server, functions: {} },
        );
        if (sent !== undefined && sent !== server) {
          expect(response!.status).toBe(303);
          expect(response!.headers.get('location')).toBe(backLocation(referer));
        } else {
          expect(response!.status).toBe(404);
        }
      },
    );
  });
});
