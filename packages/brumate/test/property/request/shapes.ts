import * as fc from 'fast-check';
import { ServerError } from '../../../src/runtime/request.ts';

/** Text that an answer must never hold when the error is not a `ServerError`. */
export const SECRET = 'SECRET-DETAIL';
/** A line of a stack, which an answer never holds. */
export const STACK = 'at /srv/private/path.ts:1:1';
/** A nonce that an error message may carry. */
export const NONCE = 'nonce-N0NCE';

export type Shape =
  | 'error'
  | 'type-error'
  | 'string'
  | 'object'
  | 'null'
  | 'with-status'
  | 'fake-server-error'
  | 'custom-stack'
  | 'cause'
  | 'aggregate'
  | 'nonce-message'
  | 'throwing-getters';

export interface Failure {
  shape: Shape | 'server-error';
  secret: string;
  status: number;
}

export const secrets: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '1', ' ', '<', '>', '&', '"'), { maxLength: 12 })
  .map((chars) => `${SECRET}:${chars.join('')}`);

export const shapes: Failure['shape'][] = [
  'error',
  'type-error',
  'string',
  'object',
  'null',
  'with-status',
  'fake-server-error',
  'custom-stack',
  'cause',
  'aggregate',
  'nonce-message',
  'throwing-getters',
  'server-error',
];

export const failureArbitrary: fc.Arbitrary<Failure> = fc.record({
  shape: fc.constantFrom(...shapes),
  secret: secrets,
  status: fc.integer({ min: 400, max: 599 }),
});

function boom(): never {
  throw new Error('getter');
}

/** Builds the thrown value of a failure. */
export function makeError(failure: Failure): unknown {
  switch (failure.shape) {
    case 'error': {
      return new Error(failure.secret);
    }
    case 'type-error': {
      return new TypeError(failure.secret);
    }
    case 'string': {
      return failure.secret;
    }
    case 'object': {
      return { message: failure.secret, status: failure.status };
    }
    case 'null': {
      return null;
    }
    case 'with-status': {
      return Object.assign(new Error(failure.secret), {
        status: failure.status,
        statusCode: failure.status,
      });
    }
    case 'fake-server-error': {
      // Looks like a `ServerError` by name, but is not one.
      return Object.assign(new Error(failure.secret), {
        name: 'ServerError',
        status: failure.status,
      });
    }
    case 'custom-stack': {
      const error = new Error(failure.secret);
      error.stack = `Error: ${failure.secret}\n    ${STACK}`;
      return error;
    }
    case 'cause': {
      // The outer message is harmless. The secret is in the cause.
      return new Error('outer', { cause: new Error(failure.secret) });
    }
    case 'aggregate': {
      return new AggregateError([new Error(failure.secret)], 'many');
    }
    case 'nonce-message': {
      return new Error(`${failure.secret} ${NONCE}`);
    }
    case 'throwing-getters': {
      // Reading any field of the error throws.
      return {
        get message(): string {
          return boom();
        },
        get stack(): string {
          return boom();
        },
        get name(): string {
          return boom();
        },
      };
    }
    case 'server-error': {
      return new ServerError(failure.secret, { status: failure.status });
    }
  }
}

/** True when the failure is an answer: a `ServerError` sends its message and status. */
export function isAnswer(failure: Failure): boolean {
  return failure.shape === 'server-error';
}

/** The shapes whose secret is in the text of the error or in its cause. */
export function holdsSecret(failure: Failure): boolean {
  return !['null', 'throwing-getters'].includes(failure.shape);
}
