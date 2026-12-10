import type { ErrorCode } from './types.js';

/**
 * The API answered with an error, or with something that is not the expected JSON.
 *
 * - `status`: HTTP status (`0` for a {@link HermailyConnectionError}).
 * - `code`: Hermaily's error code (`validation`, `rate_limited`...), or `null` when the answer did not carry the
 *   JSON error object (a body the API could not parse is rejected with a plain-text explanation).
 * - `message`: Hermaily's message, in the language chosen with `lang`.
 * - `requestId`: the `x-request-id` of the answer, if present; quote it when asking for support.
 * - `retryAfter`: seconds to wait before retrying, from the `Retry-After` header (sent with every `429`
 *   `rate_limited`), or `null` when the answer did not carry it.
 * - `body`: the answer, parsed as JSON when possible, otherwise as text.
 */
export class HermailyError extends Error {
  override name = 'HermailyError';
  readonly status: number;
  readonly code: ErrorCode | null;
  readonly requestId: string | null;
  readonly retryAfter: number | null;
  readonly body: unknown;

  constructor(
    message: string,
    init: {
      status: number;
      code?: ErrorCode | null;
      requestId?: string | null;
      retryAfter?: number | null;
      body?: unknown;
      cause?: unknown;
    },
  ) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.status = init.status;
    this.code = init.code ?? null;
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
    this.body = init.body;
  }
}

/**
 * The request never got an answer: network failure, DNS, TLS, or `timeoutMs` reached (`timedOut`). The original
 * error is in `cause`. A request cancelled with your own `AbortSignal` rejects with that signal's reason instead.
 */
export class HermailyConnectionError extends HermailyError {
  override name = 'HermailyConnectionError';
  readonly timedOut: boolean;

  constructor(message: string, init: { timedOut: boolean; cause?: unknown }) {
    super(message, { status: 0, cause: init.cause });
    this.timedOut = init.timedOut;
  }
}
