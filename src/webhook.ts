import { createHmac, timingSafeEqual } from 'node:crypto';
import type { EventData, EventType, Stream } from './types.js';

/** Header that carries the signature of every webhook, in every format. */
export const WEBHOOK_SIGNATURE_HEADER = 'X-Hermaily-Signature';
/** Default maximum age (or clock skew) of a signature, in seconds. */
export const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300;

/** Event types of the native webhook format, as listed in the contract. */
export const EVENT_TYPES: readonly EventType[] = [
  'send',
  'delivery',
  'delivery_delay',
  'bounce',
  'complaint',
  'reject',
  'open',
  'click',
  'rendering_failure',
  'unsubscribe',
];

/** The raw request body: exactly the bytes received, never a parsed and re-serialized object. */
export type RawBody = string | Uint8Array;

/**
 * Where to find the signature: a Fetch `Headers` object (Next.js, Hono, Workers), Node's `req.headers`, any
 * plain object (looked up case-insensitively), or the header value itself.
 */
export type WebhookHeaders =
  | string
  | { get(name: string): string | null }
  | Record<string, string | string[] | undefined>;

export interface VerifyOptions {
  /** Maximum age (or clock skew) of the signature in seconds; default 300, `0` disables the check. */
  toleranceSec?: number;
  /** Current time in unix seconds, for tests. Default now. */
  now?: number;
}

/** The signature is missing, malformed, too old or does not match: answer 401 and ignore the request. */
export class WebhookSignatureError extends Error {
  override name = 'WebhookSignatureError';
}

/** The body is correctly signed but is not a native-format event. */
export class WebhookPayloadError extends Error {
  override name = 'WebhookPayloadError';
}

/** The message an event refers to (`message` in the webhook body). */
export interface WebhookMessage {
  id: string;
  from: string;
  to: string[];
  subject: string;
  /** Every tag of the message, in order (filled from `tag` by older senders). */
  tags: string[];
  /** @deprecated The first tag, or `null`. Use `tags`. */
  tag: string | null;
  metadata: Record<string, unknown>;
  stream: Stream | '';
}

/** One event of the native webhook format. Delivery is at least once: use `id` to discard duplicates. */
export interface WebhookEvent {
  id: string;
  /** One of {@link EVENT_TYPES}, or a type this version of the library does not know yet. */
  type: EventType | (string & {});
  occurred_at: string;
  message: WebhookMessage;
  recipient: string | null;
  data: EventData;
}

/**
 * Checks `X-Hermaily-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>." + raw body)>` in constant
 * time and rejects timestamps outside the tolerance window. Throws {@link WebhookSignatureError}.
 */
export function verifyWebhookSignature(
  rawBody: RawBody,
  signatureHeader: string,
  secret: string,
  options: VerifyOptions = {},
): void {
  assertSecret(secret);
  const tolerance = options.toleranceSec ?? DEFAULT_WEBHOOK_TOLERANCE_SEC;

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of String(signatureHeader ?? '').split(',')) {
    const eq = part.indexOf('=');
    const key = (eq < 0 ? part : part.slice(0, eq)).trim();
    const value = eq < 0 ? '' : part.slice(eq + 1).trim();
    if (key === 't' && /^[0-9]+$/.test(value)) {
      timestamp = Number(value);
    } else if (key === 'v1' && value !== '') {
      signatures.push(value);
    }
  }
  if (timestamp === null || signatures.length === 0) {
    throw new WebhookSignatureError('The X-Hermaily-Signature header is missing or malformed.');
  }

  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (tolerance > 0 && Math.abs(now - timestamp) > tolerance) {
    throw new WebhookSignatureError('The webhook signature timestamp is outside the tolerance window.');
  }

  const expected = Buffer.from(compute(rawBody, timestamp, secret), 'utf8');
  for (const signature of signatures) {
    const given = Buffer.from(signature, 'utf8');
    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      return;
    }
  }
  throw new WebhookSignatureError('The webhook signature does not match.');
}

/** Reads a native-format webhook body into a {@link WebhookEvent}. Throws {@link WebhookPayloadError}. */
export function parseWebhookEvent(rawBody: RawBody): WebhookEvent {
  let data: unknown;
  try {
    data = JSON.parse(typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8'));
  } catch (cause) {
    throw new WebhookPayloadError('The webhook body is not valid JSON.', { cause });
  }
  if (!isObject(data)) {
    throw new WebhookPayloadError('The webhook body is not a JSON object.');
  }
  const { id, type, occurred_at: occurredAt } = data;
  const message = data.message ?? {};
  const recipient = data.recipient ?? null;
  const details = data.data ?? {};
  if (typeof id !== 'string' || typeof type !== 'string' || typeof occurredAt !== 'string') {
    throw new WebhookPayloadError('The webhook body lacks "id", "type" or "occurred_at".');
  }
  if (!isObject(message) || !isObject(details) || (recipient !== null && typeof recipient !== 'string')) {
    throw new WebhookPayloadError('The webhook body has an invalid "message", "recipient" or "data".');
  }
  if (Number.isNaN(Date.parse(occurredAt))) {
    throw new WebhookPayloadError('The webhook "occurred_at" is not a valid date.');
  }
  return { id, type, occurred_at: occurredAt, message: readMessage(message), recipient, data: details };
}

/**
 * Verifies the signature over the raw body, then parses the event. Throws {@link WebhookSignatureError} (answer
 * 401) or {@link WebhookPayloadError}.
 */
export function verifyWebhook(
  rawBody: RawBody,
  headers: WebhookHeaders,
  secret: string,
  options: VerifyOptions = {},
): WebhookEvent {
  verifyWebhookSignature(rawBody, signatureFrom(headers), secret, options);
  return parseWebhookEvent(rawBody);
}

/** Builds the `X-Hermaily-Signature` value Hermaily would send, to test your own endpoint. */
export function signWebhook(rawBody: RawBody, secret: string, timestamp: number = Math.floor(Date.now() / 1000)): string {
  assertSecret(secret);
  return `t=${timestamp},v1=${compute(rawBody, timestamp, secret)}`;
}

function compute(rawBody: RawBody, timestamp: number, secret: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.`, 'utf8').update(rawBody).digest('hex');
}

function assertSecret(secret: string): void {
  if (typeof secret !== 'string' || secret === '') {
    throw new TypeError('The Hermaily webhook secret cannot be empty.');
  }
}

function signatureFrom(headers: WebhookHeaders): string {
  if (typeof headers === 'string') {
    return headers;
  }
  if (typeof (headers as { get?: unknown }).get === 'function') {
    return (headers as { get(name: string): string | null }).get(WEBHOOK_SIGNATURE_HEADER) ?? '';
  }
  const wanted = WEBHOOK_SIGNATURE_HEADER.toLowerCase();
  for (const [name, value] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (name.toLowerCase() === wanted) {
      return (Array.isArray(value) ? value[0] : value) ?? '';
    }
  }
  return '';
}

function readMessage(m: Record<string, unknown>): WebhookMessage {
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const tag = typeof m.tag === 'string' ? m.tag : null;
  let tags = strings(m.tags);
  if (tags.length === 0 && tag) {
    tags = [tag];
  }
  return {
    id: str(m.id),
    from: str(m.from),
    to: strings(m.to),
    subject: str(m.subject),
    tags,
    tag,
    metadata: isObject(m.metadata) ? m.metadata : {},
    stream: str(m.stream) as Stream | '',
  };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
