/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import * as fc from 'fast-check';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { compile } from '../../../src/index.ts';
import { memoryStore, setCacheStore } from '../../../src/runtime/cache.ts';
import { escapeAttribute } from '../../../src/runtime/html.ts';
import { getEvent } from '../../../src/runtime/request.ts';
import { handleRoute } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';

// REQ-02. Oracle: website/docs/routing.md line 320 and website/docs/reference-security.md line 110:
// "A kept page gets the nonce of each request on its `nonce` attributes, and none when the request
// has none. A page that holds its nonce anywhere else, such as in a meta policy, in the text of a
// script or in a header, is rendered again for each request and is not kept."

type Leak = 'none' | 'meta' | 'text' | 'header' | 'csp';

const STATIC = '<h1>Hi</h1>';

/** A page that writes an inline script with the nonce of its render, and perhaps leaks it. */
function page(leak: Leak) {
  return Object.assign(
    async () => {
      const event = getEvent();
      const { nonce } = event;
      const attribute = nonce === undefined ? '' : ` nonce="${escapeAttribute(nonce)}"`;
      let extra = '';
      if (nonce !== undefined && leak === 'meta') {
        extra = `<meta http-equiv="content-security-policy" content="script-src 'nonce-${nonce}'">`;
      } else if (nonce !== undefined && leak === 'text') {
        extra = `<script${attribute}>var n = "${nonce}"</script>`;
      } else if (nonce !== undefined && leak === 'header') {
        event.headers.set('x-nonce', nonce);
      } else if (nonce !== undefined && leak === 'csp') {
        // A real policy header, as an app under a nonce policy sends it.
        event.headers.set('content-security-policy', `script-src 'nonce-${nonce}'`);
      }
      return `${STATIC}${extra}<script${attribute}>1</script>`;
    },
    { brumateId: `Page_property_nonce_${leak}` },
  );
}

async function request(leak: Leak, nonce: string | undefined) {
  const routes = { page: async () => ({ default: page(leak), cache: { maxAge: 60 } }) };
  const response = await handleRoute(routes as never, new Request('https://example.com/'), {
    nonce,
  });
  const headers: string[] = [];
  for (const [name, value] of response!.headers) {
    if (name !== 'set-cookie') {
      headers.push(`${name}: ${value}`);
    }
  }
  return {
    body: await response!.text(),
    hit: response!.headers.get('x-brumate-cache') === 'hit',
    headers,
    nonceHeader: response!.headers.get('x-nonce'),
  };
}

afterEach(() => {
  setCacheStore(memoryStore());
});

// Nonces that exercise escaping and the replacement patterns of `String.replace`.
const nonceChars = ['a', 'b', 'Z', '0', '9', '+', '/', '=', '&', '"', "'", '<', '>', '$', '`', '-'];
const nonceArbitrary = fc
  .array(fc.constantFrom(...nonceChars), { minLength: 6, maxLength: 16 })
  .map((chars) => chars.join(''))
  .filter((nonce) => !STATIC.includes(nonce) && !'script nonce'.includes(nonce));

const sequenceArbitrary = fc.record({
  leak: fc.constantFrom<Leak>('none', 'meta', 'text', 'header', 'csp'),
  nonces: fc.array(fc.option(nonceArbitrary, { nil: undefined }), { minLength: 2, maxLength: 5 }),
});

describe('request: a kept page and the nonce of a request (REQ-02)', () => {
  it('never holds the nonce of an earlier request, in the body or in a header', async () => {
    // Checks: routing.md line 320 and reference-security.md line 110, a kept page "gets the nonce of
    // each request" and a page that holds the nonce elsewhere "is not kept".
    await assertProperty(sequenceArbitrary, async ({ leak, nonces }) => {
      setCacheStore(memoryStore());
      const earlier: string[] = [];
      for (const nonce of nonces) {
        // oxlint-disable-next-line no-await-in-loop -- The requests are one sequence on one store.
        const answer = await request(leak, nonce);
        for (const old of earlier) {
          if (old === nonce || nonce?.includes(old) || old.includes(nonce ?? '\0')) {
            continue;
          }
          expect(answer.body).not.toContain(old);
          expect(answer.body).not.toContain(escapeAttribute(old));
          for (const header of answer.headers) {
            expect(header).not.toContain(old);
          }
        }
        if (nonce === undefined) {
          // A request without a nonce gets no `nonce` attribute.
          expect(answer.body).not.toContain(' nonce=');
        } else {
          expect(answer.body).toContain(`<script nonce="${escapeAttribute(nonce)}">1</script>`);
          earlier.push(nonce);
        }
      }
    });
  });

  it('renders a page again for each request when the page holds its nonce outside an attribute', async () => {
    // Checks: reference-security.md line 110, such a page "is rendered again for each request".
    await assertProperty(
      fc.record({
        leak: fc.constantFrom<Leak>('meta', 'text', 'header', 'csp'),
        nonces: fc.array(nonceArbitrary, { minLength: 2, maxLength: 4 }),
      }),
      async ({ leak, nonces }) => {
        setCacheStore(memoryStore());
        for (const nonce of nonces) {
          // oxlint-disable-next-line no-await-in-loop -- The requests are one sequence on one store.
          const answer = await request(leak, nonce);
          expect(answer.hit).toBe(false);
          if (leak === 'header') {
            expect(answer.nonceHeader).toBe(nonce);
          }
        }
      },
    );
  });

  it('serves a kept page to a request with the same cache key whatever nonce it has', async () => {
    // Checks: routing.md line 320, "a page under a nonce policy can be kept" when its nonce is only
    // on `nonce` attributes: the second request is a hit and renders nothing again.
    await assertProperty(fc.tuple(nonceArbitrary, nonceArbitrary), async ([first, second]) => {
      setCacheStore(memoryStore());
      const one = await request('none', first);
      expect(one.hit).toBe(false);
      const two = await request('none', second);
      expect(two.hit).toBe(true);
      expect(two.body).toContain(`<script nonce="${escapeAttribute(second)}">1</script>`);
    });
  });
});

// A page that streams: a `#loading` block whose body comes in a later chunk, with the nonce on its
// state record. A kept page holds the whole body, so a late chunk must not hold an old nonce either.
const streamed = `<script module>
  export const cache = { maxAge: 60 };

  export function slow(): Promise<string> {
    return new Promise((resolve) => setTimeout(() => resolve('later'), 2));
  }
</script>

<script>
  import { $memo } from 'brumate/signals';

  const late = $memo(await slow());
</script>

<p>Page</p>
#loading {
  <p class="late">{late}</p>
} #else {
  <p class="fallback">Loading</p>
}
`;

function streamedRequest(view: unknown, nonce: string | undefined): Promise<Response | undefined> {
  return handleRoute({ page: async () => view } as never, new Request('https://example.com/'), {
    nonce,
  });
}

describe('request: a kept page that streams (REQ-02)', () => {
  const root = resolve(import.meta.dirname, '../../.output/property');
  let dir: string;
  let view: unknown;

  beforeAll(async () => {
    mkdirSync(root, { recursive: true });
    dir = mkdtempSync(join(root, 'kept-'));
    const compiled = compile(streamed, {
      filename: 'Streamed.brm',
      path: join(dir, 'Streamed.brm'),
    });
    writeFileSync(join(dir, 'Streamed.brm.ts'), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
    view = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'Streamed.brm.ts')).href);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('is kept at all, so the property below is not empty', async () => {
    // Checks: routing.md line 320, a page under a nonce policy can be kept when only attributes hold it.
    setCacheStore(memoryStore());
    const first = await streamedRequest(view, 'first-nonce');
    await first!.text();
    const second = await streamedRequest(view, 'second-nonce');
    expect(second!.headers.get('x-brumate-cache')).toBe('hit');
  });

  it('holds only the nonce of the request that it is served to, in every chunk', async () => {
    // Checks: routing.md line 320, a kept page gets the nonce of each request, in the late chunks too.
    await assertProperty(
      fc.array(fc.option(nonceArbitrary, { nil: undefined }), { minLength: 2, maxLength: 4 }),
      async (nonces) => {
        setCacheStore(memoryStore());
        const earlier: string[] = [];
        for (const nonce of nonces) {
          // oxlint-disable-next-line no-await-in-loop -- The requests are one sequence on one store.
          const response = await handleRoute(
            { page: async () => view } as never,
            new Request('https://example.com/'),
            { nonce },
          );
          // oxlint-disable-next-line no-await-in-loop -- The body is read before the next request.
          const body = await response!.text();
          expect(body).toContain('later');
          for (const old of earlier) {
            if (old !== nonce && !nonce?.includes(old) && !old.includes(nonce ?? '\0')) {
              expect(body).not.toContain(old);
              expect(body).not.toContain(escapeAttribute(old));
            }
          }
          if (nonce === undefined) {
            expect(body).not.toContain(' nonce=');
          } else {
            expect(body).toContain(`nonce="${escapeAttribute(nonce)}"`);
            earlier.push(nonce);
          }
        }
      },
      // Each run waits for a timer, so the count is capped, whatever FC_RUNS says.
      { runs: 150 },
    );
  });
});
