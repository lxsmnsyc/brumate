/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import * as fc from 'fast-check';
import { toJSON } from 'seroval';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, handleRoute, isCrossSite } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';

// REQ-01. Oracle: website/docs/reference-security.md "Calls from other sites" and
// docs/decisions.md line 34. A model of the rules there is checked against `isCrossSite` and against
// `handleRequest` and `handleRoute`.
//
// The oracle is host-based, because reference-security.md says an origin is refused when it "names a
// host other than the host of the request" and is silent on the scheme, the port, a trailing dot, the
// case of a name and the form of a listed origin. So the model has three answers: `same` and `cross`
// where the page decides, and `either` where it is silent. Both answers pass for `either`, but the
// check must give the same answer for a given request in every place that calls it.

const PAGE = 'https://example.com';

type Verdict = 'same' | 'cross' | 'either';

interface Authority {
  /** The name as written, which may have capitals and a trailing dot. */
  name: string;
  /** The port as written, or null. */
  port: string | null;
}

interface OriginSpec extends Authority {
  scheme: string;
  path: string;
  userinfo: string;
}

const names = [
  'example.com',
  'EXAMPLE.com',
  'Example.COM',
  'app.example.com',
  'evil.test',
  'example.com.evil.test',
  'localhost',
  '[::1]',
  'proxy.test',
];
const ports = [null, null, null, '443', '80', '3000', '8443'];
const schemes = ['http', 'https', 'HTTP', 'HTTPS'];
const paths = ['', '', '', '/', '/x', '/x/y?q=1'];
const userinfos = ['', '', '', '', 'user@', 'example.com@'];
const fetchSites = [
  'same-origin',
  'same-site',
  'cross-site',
  'none',
  'Cross-Site',
  'SAME-SITE',
  ' cross-site',
  'cross-site ',
  'bogus',
  '',
];
const hostHeaders = [
  'example.com',
  'EXAMPLE.com',
  'app.example.com',
  'example.com:8443',
  'example.com:443',
  '[::1]:3000',
  'proxy.test',
  'evil.test',
  'localhost:3000',
  'example.com.',
];
const rawOrigins = ['null', '', 'garbage', 'https://', 'https://exa mple.com', 'ftp:/x'];

const originSpecArbitrary: fc.Arbitrary<OriginSpec> = fc.record({
  scheme: fc.constantFrom(...schemes),
  name: fc.oneof(
    fc.constantFrom(...names),
    fc.constantFrom(...names).map((name) => `${name}.`),
  ),
  port: fc.constantFrom(...ports),
  path: fc.constantFrom(...paths),
  userinfo: fc.constantFrom(...userinfos),
});

function writeOrigin(spec: OriginSpec): string {
  return `${spec.scheme}://${spec.userinfo}${spec.name}${spec.port === null ? '' : `:${spec.port}`}${spec.path}`;
}

/** The origin header: a parsed spec for the model, or a raw text that names no host. */
type OriginInput = { spec: OriginSpec; text: string } | { spec?: undefined; text: string };

const originArbitrary: fc.Arbitrary<OriginInput> = fc.oneof(
  { weight: 8, arbitrary: originSpecArbitrary.map((spec) => ({ spec, text: writeOrigin(spec) })) },
  { weight: 1, arbitrary: fc.constantFrom(...rawOrigins).map((text) => ({ text })) },
);

interface Case {
  origin: OriginInput | undefined;
  site: string | undefined;
  host: string | undefined;
  forwarded: string | undefined;
  /** Listed origins, as the plugin option holds them. */
  listed: string[];
}

const listedArbitrary = fc.array(
  fc.oneof(
    originSpecArbitrary.map(writeOrigin),
    // A listed origin as the app writes it, with the case or the slash changed.
    originSpecArbitrary.map((spec) => `${writeOrigin(spec).toLowerCase()}/`),
  ),
  { maxLength: 3 },
);

const caseArbitrary: fc.Arbitrary<Case> = fc.record({
  origin: fc.option(originArbitrary, { nil: undefined }),
  site: fc.option(fc.constantFrom(...fetchSites), { nil: undefined }),
  host: fc.option(fc.constantFrom(...hostHeaders), { nil: undefined }),
  forwarded: fc.option(fc.constantFrom(...hostHeaders), { nil: undefined }),
  listed: listedArbitrary,
});

function makeRequest(
  input: Case,
  method = 'POST',
  url = `${PAGE}/_brumate/go`,
  body?: string,
): Request {
  const headers = new Headers();
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (input.origin !== undefined) {
    headers.set('origin', input.origin.text);
  }
  if (input.site !== undefined) {
    headers.set('sec-fetch-site', input.site);
  }
  if (input.host !== undefined) {
    headers.set('host', input.host);
  }
  if (input.forwarded !== undefined) {
    headers.set('x-forwarded-host', input.forwarded);
  }
  // A GET has no body, so only the other methods send it.
  const init: RequestInit = { method, headers };
  if (method !== 'GET') {
    init.body = body;
  }
  return new Request(url, init);
}

function defaultPort(scheme: string): string {
  return scheme.toLowerCase() === 'http' ? '80' : '443';
}

/** Splits `name:port`, with a name in brackets for IPv6. */
function parseAuthority(text: string): Authority {
  const close = text.indexOf(']');
  const colon = close === -1 ? text.lastIndexOf(':') : text.indexOf(':', close);
  if (colon === -1) {
    return { name: text, port: null };
  }
  return { name: text.slice(0, colon), port: text.slice(colon + 1) };
}

function trimDot(name: string): { name: string; dot: boolean } {
  const lower = name.toLowerCase();
  return lower.endsWith('.')
    ? { name: lower.slice(0, -1), dot: true }
    : { name: lower, dot: false };
}

/** Compares the host of an origin with one host of the request. */
function compareHost(spec: OriginSpec, own: Authority): Verdict {
  const origin = trimDot(spec.name);
  const mine = trimDot(own.name);
  if (origin.name !== mine.name) {
    return 'cross';
  }
  if (origin.dot !== mine.dot) {
    // The page is silent on a trailing dot.
    return 'either';
  }
  // A port that is the default of the scheme is the same as no port.
  const originPort = spec.port === defaultPort(spec.scheme) ? null : spec.port;
  if (originPort !== own.port) {
    // The Host header may spell out the default port; the page is silent on that.
    return own.port === defaultPort(spec.scheme) && originPort === null ? 'either' : 'cross';
  }
  // The request is https. The page names the host only, so another scheme is not decided.
  return spec.scheme.toLowerCase() === 'https' ? 'same' : 'either';
}

/** What the security page decides for a request. */
function verdictOf(input: Case): Verdict {
  const { origin } = input;
  if (origin === undefined) {
    // Rule 2: no Origin, so Sec-Fetch-Site decides. No header at all is allowed.
    if (input.site === 'cross-site' || input.site === 'same-site') {
      return 'cross';
    }
    if (input.site === undefined || input.site === 'same-origin' || input.site === 'none') {
      return 'same';
    }
    // Other spellings never come from a browser, and the page is silent on them.
    return 'either';
  }
  if (origin.text === 'null') {
    return 'cross';
  }
  // A listed origin is always allowed. The page is silent on a listed origin that is spelled another
  // way, so a case or slash variant of the text is not decided.
  if (input.listed.includes(origin.text)) {
    return 'same';
  }
  const near = origin.text.toLowerCase().replace(/\/$/, '');
  const nearListed = input.listed.some((text) => text.toLowerCase().replace(/\/$/, '') === near);
  if (origin.spec === undefined) {
    // An origin that names no host cannot be the host of the request.
    return nearListed ? 'either' : 'cross';
  }
  const own: Authority[] = [{ name: 'example.com', port: null }];
  if (input.host !== undefined) {
    own.push(parseAuthority(input.host));
  }
  if (input.forwarded !== undefined) {
    own.push(parseAuthority(input.forwarded));
  }
  const results = new Set(own.map((authority) => compareHost(origin.spec!, authority)));
  let verdict: Verdict = 'cross';
  if (results.has('same')) {
    verdict = 'same';
  } else if (results.has('either')) {
    verdict = 'either';
  }
  if (verdict === 'cross' && nearListed) {
    return 'either';
  }
  return verdict;
}

/** Checks the answer of `isCrossSite` against the model, and returns it. */
function checkedAnswer(input: Case, request: Request): boolean {
  const actual = isCrossSite(request, { origins: input.listed });
  const verdict = verdictOf(input);
  if (verdict !== 'either') {
    expect(actual).toBe(verdict === 'cross');
  }
  return actual;
}

describe('request: cross-site check (REQ-01)', () => {
  it('matches the rules of the security page for any origin, fetch site and host headers', async () => {
    // Checks: reference-security.md rules 1 and 2, the `origins` option and the allowed no-header case.
    await assertProperty(caseArbitrary, (input) => {
      expect(typeof checkedAnswer(input, makeRequest(input))).toBe('boolean');
    });
  });

  it('never accepts an origin that names another host, whatever surrounds the name', async () => {
    // Checks: rule 1, "names a host other than the host of the request": userinfo, a path, the case
    // of the scheme and a longer name that starts with the host do not make another host the same.
    await assertProperty(
      fc.tuple(
        fc.constantFrom('', 'user@', 'example.com@', 'example.com:80@'),
        fc.constantFrom('', '/', '/x', '/example.com'),
        fc.constantFrom('http', 'https', 'HTTPS'),
        fc.constantFrom('evil.test', 'example.com.evil.test', 'xexample.com', 'example.com.test'),
      ),
      ([userinfo, path, scheme, name]) => {
        const origin = `${scheme}://${userinfo}${name}${path}`;
        const request = new Request(`${PAGE}/_brumate/go`, {
          method: 'POST',
          headers: { origin },
        });
        expect(isCrossSite(request)).toBe(true);
      },
    );
  });

  it('ignores Sec-Fetch-Site when Origin is present', async () => {
    // Checks: rule 2 applies only "and it has no Origin".
    await assertProperty(
      fc.tuple(
        caseArbitrary.filter((input) => input.origin !== undefined),
        fc.constantFrom(...fetchSites),
      ),
      ([input, site]) => {
        const first = isCrossSite(makeRequest({ ...input, site: undefined }), {
          origins: input.listed,
        });
        const second = isCrossSite(makeRequest({ ...input, site }), { origins: input.listed });
        expect(second).toBe(first);
      },
    );
  });

  it('allows a listed origin whatever the other headers say', async () => {
    // Checks: "Origins in the `origins` option of the plugin are always allowed".
    await assertProperty(
      fc.tuple(caseArbitrary, originSpecArbitrary.map(writeOrigin)),
      ([input, text]) => {
        const request = makeRequest({ ...input, origin: { text } });
        expect(isCrossSite(request, { origins: [text] })).toBe(false);
      },
    );
  });

  it('refuses a null origin even when a list is given', async () => {
    // Checks: rule 1, "Its `Origin` header is `null`".
    await assertProperty(caseArbitrary, (input) => {
      const request = makeRequest({ ...input, origin: { text: 'null' } });
      expect(isCrossSite(request, { origins: input.listed })).toBe(true);
    });
  });

  it('does not depend on the method', async () => {
    // Checks: the check reads headers only, so every method gets the same answer.
    await assertProperty(
      fc.tuple(caseArbitrary, fc.constantFrom('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
      ([input, method]) => {
        const post = isCrossSite(makeRequest(input, 'POST'), { origins: input.listed });
        const other = isCrossSite(makeRequest(input, method), { origins: input.listed });
        expect(other).toBe(post);
      },
    );
  });
});

describe('request: calls from other sites answer 403 before anything runs (REQ-01)', () => {
  it('answers 403 and runs neither the middleware nor the function when the check says cross-site', async () => {
    // Checks: security page, "The check runs before any middleware, so a refused call never reaches
    // src/middleware.ts"; decisions.md line 34, answer 403.
    await assertProperty(caseArbitrary, async (input) => {
      let runs = 0;
      const request = makeRequest(input, 'POST', undefined, JSON.stringify(toJSON([])));
      const cross = checkedAnswer(input, request.clone());
      const response = await handleRequest(
        {
          go: () => {
            runs++;
            return 1;
          },
        },
        request,
        '/_brumate',
        {
          origins: input.listed,
          middleware: async (_event, next) => {
            runs++;
            return next();
          },
        },
      );
      expect(response).toBeDefined();
      if (cross) {
        expect(response!.status).toBe(403);
        expect(runs).toBe(0);
      } else {
        expect(response!.status).toBe(200);
        // The middleware and the function both ran.
        expect(runs).toBe(2);
      }
    });
  });

  it('does not answer a request that is not a POST call, so nothing runs for it', async () => {
    // Checks: a handler answers only POST under the prefix, so other handlers can take the rest, and
    // a function never runs for another method, from any site.
    await assertProperty(
      fc.tuple(caseArbitrary, fc.constantFrom('GET', 'PUT', 'PATCH', 'DELETE')),
      async ([input, method]) => {
        let runs = 0;
        const response = await handleRequest(
          {
            go: () => {
              runs++;
            },
          },
          makeRequest(input, method, undefined, JSON.stringify(toJSON([]))),
          '/_brumate',
          {
            origins: input.listed,
            middleware: async (_event, next) => {
              runs++;
              return next();
            },
          },
        );
        expect(response).toBeUndefined();
        expect(runs).toBe(0);
      },
    );
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const tree = { page: async () => ({ default: async () => '<p>Hi</p>' }) };

describe('request: form posts to a page from other sites (REQ-01)', () => {
  it('answers 403 before the action or the middleware runs', async () => {
    // Checks: security page table, "Form posts to a page with `?__action=<id>`" are checked, before
    // any middleware.
    // A post with no form body fails to read, which logs; the log is not under test.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await assertProperty(caseArbitrary, async (input) => {
      let runs = 0;
      const request = makeRequest(input, 'POST', `${PAGE}/?__action=go`);
      const cross = checkedAnswer(input, request.clone());
      const response = await handleRoute(tree as never, request, {
        origins: input.listed,
        functions: {
          go: () => {
            runs++;
          },
        },
        middleware: async (_event, next) => {
          runs++;
          return next();
        },
      });
      if (cross) {
        expect(response!.status).toBe(403);
        expect(runs).toBe(0);
      } else {
        expect(response!.status).not.toBe(403);
      }
    });
  });

  it('never runs the action for a request that is not a POST', async () => {
    // Checks: the security table lists "Pages that answer `GET`" as not checked, and only a POST
    // runs a function through `?__action=<id>`, so no method but POST reaches the function.
    await assertProperty(
      fc.tuple(caseArbitrary, fc.constantFrom('GET', 'PUT', 'PATCH', 'DELETE')),
      async ([input, method]) => {
        let runs = 0;
        const response = await handleRoute(
          tree as never,
          makeRequest(input, method, `${PAGE}/?__action=go`),
          {
            origins: input.listed,
            functions: {
              go: () => {
                runs++;
              },
            },
          },
        );
        expect(runs).toBe(0);
        if (method === 'GET') {
          expect(response!.status).toBe(200);
        }
      },
    );
  });
});
