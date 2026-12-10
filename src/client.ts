import { HermailyConnectionError, HermailyError } from './errors.js';
import type {
  Accepted,
  BatchResult,
  ContactCreated,
  ContactRequest,
  ErrorBody,
  ErrorCode,
  KeyDomain,
  Message,
  SendRequest,
} from './types.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.hermaily.com';
export const DEFAULT_TIMEOUT_MS = 30_000;
/** Most messages `POST /v1/send/batch` accepts in one request. */
export const MAX_BATCH_SIZE = 500;

export type Lang = 'en' | 'es';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HermailyOptions {
  /** API key of a verified domain (`hm_...`), from https://app.hermaily.com/api-keys. */
  apiKey: string;
  /** Default `https://api.hermaily.com`. */
  baseUrl?: string;
  /** Language of the API's error messages: `en` (default) or `es`. Sent as `Accept-Language`. */
  lang?: Lang;
  /** A `fetch` implementation; default the global one (Node 18+). */
  fetch?: FetchLike;
  /** Give up on a request after this many milliseconds (default 30000; `0` waits forever). */
  timeoutMs?: number;
}

export interface RequestOptions {
  /** Cancels the request; the promise rejects with the signal's reason. */
  signal?: AbortSignal;
  /** Overrides the client's `timeoutMs` for this call. */
  timeoutMs?: number;
}

/**
 * Client of Hermaily's native API (`/v1`). Every method resolves with the API's JSON answer and rejects with a
 * {@link HermailyError} (or {@link HermailyConnectionError}) otherwise. Requests are not retried.
 */
export class Hermaily {
  readonly baseUrl: string;
  readonly lang: Lang;
  readonly timeoutMs: number;
  readonly #apiKey: string;
  readonly #fetch: FetchLike;

  constructor(options: HermailyOptions) {
    const { apiKey, baseUrl = DEFAULT_BASE_URL, lang = 'en', fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = options ?? {};
    if (typeof apiKey !== 'string' || apiKey === '') {
      throw new TypeError('Hermaily: apiKey is required (create one at https://app.hermaily.com/api-keys).');
    }
    if (lang !== 'en' && lang !== 'es') {
      throw new RangeError(`Hermaily: lang must be "en" or "es", got "${String(lang)}".`);
    }
    const f = fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (typeof f !== 'function') {
      throw new TypeError('Hermaily: no fetch available. Use Node 18 or later, or pass a fetch implementation.');
    }
    this.#apiKey = apiKey;
    this.#fetch = f;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.lang = lang;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Queues one message (`POST /v1/send`). Resolving means accepted, not delivered: check `status` (`queued`,
   * `held` or `suppressed`) and follow the message with {@link getMessage} or webhooks.
   */
  send(message: SendRequest, options?: RequestOptions): Promise<Accepted> {
    return this.#request<Accepted>('POST', '/v1/send', message, options);
  }

  /**
   * Sends up to 500 messages (`POST /v1/send/batch`). Each one is admitted on its own: the answer has one entry
   * per message, in order, which is either {@link Accepted} or an error object (see {@link isBatchError}). The
   * call itself succeeds even when some or all entries failed.
   */
  sendBatch(messages: SendRequest[], options?: RequestOptions): Promise<BatchResult> {
    if (!Array.isArray(messages)) {
      return Promise.reject(new TypeError('Hermaily: sendBatch() takes an array of messages.'));
    }
    if (messages.length > MAX_BATCH_SIZE) {
      return Promise.reject(
        new RangeError(`Hermaily: a batch holds at most ${MAX_BATCH_SIZE} messages, got ${messages.length}.`),
      );
    }
    return this.#request<BatchResult>('POST', '/v1/send/batch', messages, options);
  }

  /** Current status of a message of the key's domain and every event recorded for it (`GET /v1/messages/{id}`). */
  getMessage(id: string, options?: RequestOptions): Promise<Message> {
    return this.#request<Message>('GET', `/v1/messages/${encodeURIComponent(id)}`, undefined, options);
  }

  /** The key's domain, whether it is verified and whether the account can send (`GET /v1/domain`). */
  getDomain(options?: RequestOptions): Promise<KeyDomain> {
    return this.#request<KeyDomain>('GET', '/v1/domain', undefined, options);
  }

  /**
   * Creates the contact in the key's domain, or updates it if the address exists, with proof of consent
   * (`POST /v1/contacts`). A contact who unsubscribed is refused with code `conflict` (HTTP 409).
   */
  upsertContact(contact: ContactRequest, options?: RequestOptions): Promise<ContactCreated> {
    return this.#request<ContactCreated>('POST', '/v1/contacts', contact, options);
  }

  async #request<T>(method: 'GET' | 'POST', path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    const userSignal = options.signal;
    if (userSignal?.aborted) {
      throw userSignal.reason;
    }
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : undefined;
    const onAbort = () => controller.abort(userSignal?.reason);
    userSignal?.addEventListener('abort', onAbort, { once: true });

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: 'application/json',
      'Accept-Language': this.lang,
      'User-Agent': `hermaily-node/${VERSION}`,
    };
    const init: RequestInit = { method, headers, signal: controller.signal };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(this.baseUrl + path, init);
      text = await response.text();
    } catch (cause) {
      if (userSignal?.aborted) {
        throw userSignal.reason;
      }
      if (timedOut) {
        throw new HermailyConnectionError(`Hermaily did not answer within ${timeoutMs} ms.`, { timedOut: true, cause });
      }
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new HermailyConnectionError(`Could not reach Hermaily at ${this.baseUrl}: ${reason}`, { timedOut: false, cause });
    } finally {
      clearTimeout(timer);
      userSignal?.removeEventListener('abort', onAbort);
    }

    const requestId = response.headers.get('x-request-id');
    const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
    let json: unknown;
    let isJson = false;
    if (text !== '') {
      try {
        json = JSON.parse(text);
        isJson = true;
      } catch {
        // Bodies the API could not parse are rejected with a plain-text explanation.
      }
    }

    if (response.ok) {
      if (!isJson) {
        throw new HermailyError(`Unexpected answer from Hermaily: ${describe(text, response.status)}`, {
          status: response.status,
          requestId,
          body: text,
        });
      }
      return json as T;
    }

    const detail = isJson ? errorDetail(json) : null;
    if (detail) {
      throw new HermailyError(detail.message, {
        status: response.status,
        code: detail.code,
        requestId,
        retryAfter,
        body: json,
      });
    }
    throw new HermailyError(describe(text, response.status), {
      status: response.status,
      requestId,
      retryAfter,
      body: isJson ? json : text,
    });
  }
}

/** Whether an entry of {@link BatchResult.data} is an error rather than an accepted message. */
export function isBatchError(entry: Accepted | ErrorBody): entry is ErrorBody {
  return typeof entry === 'object' && entry !== null && 'error' in entry;
}

function errorDetail(json: unknown): { code: ErrorCode; message: string } | null {
  if (typeof json !== 'object' || json === null) {
    return null;
  }
  const error = (json as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const { code, message } = error as { code?: unknown; message?: unknown };
  return typeof code === 'string' && typeof message === 'string' ? { code: code as ErrorCode, message } : null;
}

function describe(text: string, status: number): string {
  const trimmed = text.trim().slice(0, 500);
  return trimmed === '' ? `HTTP ${status}` : `${trimmed} (HTTP ${status})`;
}

/** Seconds in a `Retry-After` header; Hermaily only sends whole seconds, so an HTTP date gives `null`. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\s*\d+\s*$/.test(value)) {
    return null;
  }
  return Number(value.trim());
}
