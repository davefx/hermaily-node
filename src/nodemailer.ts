// Nodemailer transport that sends through Hermaily's API (POST /v1/send) instead of SMTP.
// Nodemailer is an optional peer dependency: this module never imports it, it only implements the transport
// interface (name, version, send, verify) that nodemailer.createTransport() accepts.
import { Hermaily, type HermailyOptions } from './client.js';
import type { Accepted, Attachment, SendRequest, Stream } from './types.js';
import { VERSION } from './version.js';

/** Hermaily fields that Nodemailer has no option for. Pass them as `hermaily` in the mail options. */
export interface HermailyMailExtras {
  /** Tags of the message (added after any `X-Hermaily-Tag` header). Up to 10. */
  tags?: string[];
  /** Your own data; it comes back in every webhook as `message.metadata`. */
  metadata?: Record<string, unknown>;
  stream?: Stream;
  trackOpens?: boolean;
  trackClicks?: boolean;
}

/**
 * Add to Nodemailer's options type: `const mail: SendMailOptions & HermailyMailOptions = { ..., hermaily: {...} }`.
 */
export interface HermailyMailOptions {
  hermaily?: HermailyMailExtras;
}

export type HermailyTransportOptions =
  | (Partial<HermailyOptions> & { apiKey: string; client?: undefined })
  | { client: Hermaily; apiKey?: undefined };

/** What `sendMail()` resolves with. `messageId` is Hermaily's message id (use it with `getMessage()`). */
export interface HermailySentInfo {
  envelope: { from: string | false; to: string[] };
  messageId: string;
  accepted: string[];
  rejected: string[];
  pending: string[];
  response: string;
  /** The API's answer, including `status` (`queued`, `held` or `suppressed`). */
  hermaily: Accepted;
}

// The parts of Nodemailer's MailMessage this transport reads (stable from Nodemailer 6 to 10).
interface ParsedAddress {
  name?: string;
  address?: string;
  group?: ParsedAddress[];
}
type HeaderValue = string | string[] | { prepared?: boolean; value: string } | undefined;
interface NodemailerAttachment {
  filename?: string | false;
  content?: string | Uint8Array;
  encoding?: string;
  contentType?: string;
  cid?: string;
  raw?: unknown;
}
interface NodemailerData {
  from?: ParsedAddress | null;
  to?: ParsedAddress[] | null;
  cc?: ParsedAddress[] | null;
  bcc?: ParsedAddress[] | null;
  replyTo?: ParsedAddress[] | null;
  subject?: string;
  text?: unknown;
  html?: unknown;
  watchHtml?: unknown;
  amp?: unknown;
  icalEvent?: unknown;
  alternatives?: unknown[];
  raw?: unknown;
  headers?: Record<string, HeaderValue> | Array<{ key: string; value: string }>;
  attachments?: NodemailerAttachment[];
  envelope?: { from: string | false; to: string[] };
  normalizedHeaders?: Record<string, string>;
  hermaily?: HermailyMailExtras;
}
/** The object Nodemailer hands to `send()`. */
export interface NodemailerMail {
  data: Record<string, unknown>;
  message?: { getEnvelope(): { from: string | false; to: string[] } };
  normalize(callback: (err: Error | null, data?: Record<string, unknown>) => void): void;
}

/** Headers that are fields of the request, or that Hermaily sets itself: never copied to `headers`. */
const HEADERS_TO_BYPASS = new Set([
  'from', 'to', 'cc', 'bcc', 'reply-to', 'sender', 'subject', 'date', 'message-id', 'return-path',
  'mime-version', 'content-type', 'content-transfer-encoding',
  'x-hermaily-stream', 'x-hermaily-tag', 'x-hermaily-track-opens', 'x-hermaily-track-clicks',
]);

/** Nodemailer content Hermaily's API cannot carry; refused instead of being dropped without a word. */
const UNSUPPORTED = ['raw', 'icalEvent', 'amp', 'watchHtml', 'alternatives'] as const;

export class HermailyTransport {
  readonly name = 'Hermaily';
  readonly version = VERSION;
  readonly client: Hermaily;

  constructor(options: HermailyTransportOptions) {
    if (options?.client instanceof Hermaily) {
      this.client = options.client;
    } else if (options && typeof options.apiKey === 'string' && options.apiKey !== '') {
      this.client = new Hermaily(options as HermailyOptions);
    } else {
      throw new TypeError('Hermaily transport: pass apiKey (or a Hermaily client as client).');
    }
  }

  send(mail: NodemailerMail, callback: (err: Error | null, info?: HermailySentInfo) => void): void {
    try {
      assertSupported(mail.data as NodemailerData);
    } catch (err) {
      setImmediate(() => callback(err as Error));
      return;
    }
    mail.normalize((err, normalized) => {
      if (err || !normalized) {
        callback(err ?? new Error('Hermaily transport: Nodemailer could not prepare the message.'));
        return;
      }
      const data = normalized as NodemailerData;
      let request: SendRequest;
      try {
        request = toSendRequest(data);
      } catch (e) {
        callback(e as Error);
        return;
      }
      this.client.send(request).then(
        (accepted) =>
          callback(null, {
            envelope: data.envelope ?? mail.message?.getEnvelope() ?? { from: false, to: [] },
            messageId: accepted.id,
            accepted: accepted.to ?? [],
            rejected: [],
            pending: [],
            response: `202 Accepted (${accepted.status})`,
            hermaily: accepted,
          }),
        (e: Error) => callback(e),
      );
    });
  }

  /**
   * Checks the key with `GET /v1/domain`: resolves `true` if it can send, otherwise rejects explaining why.
   * Called by `transporter.verify()`.
   */
  verify(): Promise<true>;
  verify(callback: (err: Error | null, success?: true) => void): void;
  verify(callback?: (err: Error | null, success?: true) => void): Promise<true> | void {
    const result = this.client.getDomain().then((d) => {
      if (d.can_send) {
        return true as const;
      }
      const why = [
        d.verified ? null : `the domain ${d.domain} is not verified`,
        d.account_status === 'active' ? null : `the account is ${d.account_status}`,
      ].filter(Boolean);
      throw new Error(
        `Hermaily: this API key cannot send yet (${why.length ? why.join(', ') : `domain ${d.domain}: new terms to accept in the dashboard`}).`,
      );
    });
    if (!callback) {
      return result;
    }
    result.then(
      (ok) => callback(null, ok),
      (e: Error) => callback(e),
    );
  }
}

/** `nodemailer.createTransport(hermailyTransport({ apiKey: process.env.HERMAILY_API_KEY }))` */
export function hermailyTransport(options: HermailyTransportOptions): HermailyTransport {
  return new HermailyTransport(options);
}

function assertSupported(data: NodemailerData): void {
  for (const key of UNSUPPORTED) {
    const value = data[key];
    if (value !== undefined && value !== null && value !== false && !(Array.isArray(value) && value.length === 0)) {
      throw new Error(`Hermaily transport: "${key}" is not supported by the Hermaily API; send it over SMTP instead.`);
    }
  }
  if (data.attachments?.some((a) => a && a.raw !== undefined)) {
    throw new Error('Hermaily transport: "raw" attachments are not supported by the Hermaily API; use content or path.');
  }
}

function toSendRequest(data: NodemailerData): SendRequest {
  const request: SendRequest = {
    from: data.from ? formatAddresses([data.from])[0] ?? '' : '',
    to: formatAddresses(data.to),
    subject: data.subject ?? '',
  };
  const cc = formatAddresses(data.cc);
  const bcc = formatAddresses(data.bcc);
  const replyTo = formatAddresses(data.replyTo);
  if (cc.length) request.cc = cc;
  if (bcc.length) request.bcc = bcc;
  if (replyTo.length) request.reply_to = replyTo;
  if (typeof data.text === 'string') request.text = data.text;
  if (typeof data.html === 'string') request.html = data.html;

  const attachments = (data.attachments ?? []).map(toAttachment);
  if (attachments.length) request.attachments = attachments;

  const headers: Record<string, string> = {};
  const tags: string[] = [];
  for (const [name, values] of headerEntries(data.headers)) {
    const lower = name.toLowerCase();
    const value = values[0] ?? '';
    switch (lower) {
      case 'x-hermaily-stream':
        request.stream = value.trim() as Stream;
        break;
      case 'x-hermaily-tag':
        tags.push(...values);
        break;
      case 'x-hermaily-track-opens':
        request.track_opens = flag(name, value);
        break;
      case 'x-hermaily-track-clicks':
        request.track_clicks = flag(name, value);
        break;
    }
    if (!HEADERS_TO_BYPASS.has(lower)) {
      headers[name] = value;
    }
  }
  // Threading and List-* headers that Nodemailer builds from inReplyTo, references and list.
  for (const [key, value] of Object.entries(data.normalizedHeaders ?? {})) {
    const name = key === 'in-reply-to' ? 'In-Reply-To' : key === 'references' ? 'References' : key.startsWith('list-') ? key : null;
    if (name && !Object.keys(headers).some((h) => h.toLowerCase() === key)) {
      headers[name] = value;
    }
  }

  const extras = data.hermaily ?? {};
  tags.push(...(extras.tags ?? []));
  if (extras.stream !== undefined) request.stream = extras.stream;
  if (extras.trackOpens !== undefined) request.track_opens = extras.trackOpens;
  if (extras.trackClicks !== undefined) request.track_clicks = extras.trackClicks;

  if (Object.keys(headers).length) request.headers = headers;
  const uniqueTags = [...new Set(tags)];
  if (uniqueTags.length) request.tags = uniqueTags;
  if (extras.metadata && Object.keys(extras.metadata).length) request.metadata = extras.metadata;
  return request;
}

function formatAddresses(list: ParsedAddress[] | null | undefined): string[] {
  const out: string[] = [];
  for (const a of list ?? []) {
    if (a.group) {
      out.push(...formatAddresses(a.group));
    } else if (a.address) {
      out.push(a.name ? `"${a.name.replace(/(["\\])/g, '\\$1')}" <${a.address}>` : a.address);
    }
  }
  return out;
}

function toAttachment(a: NodemailerAttachment, index: number): Attachment {
  let content: string;
  if (typeof a.content === 'string') {
    const encoding = (a.encoding ?? 'utf8').toLowerCase();
    content = encoding === 'base64' ? a.content.replace(/\s+/g, '') : Buffer.from(a.content, encoding as BufferEncoding).toString('base64');
  } else if (a.content instanceof Uint8Array) {
    content = Buffer.from(a.content).toString('base64');
  } else {
    throw new Error(`Hermaily transport: attachment ${index + 1} has no content.`);
  }
  const attachment: Attachment = { filename: a.filename || `attachment-${index + 1}`, content };
  if (a.contentType) attachment.content_type = a.contentType;
  if (a.cid) attachment.content_id = a.cid;
  return attachment;
}

function headerEntries(headers: NodemailerData['headers']): Array<[string, string[]]> {
  if (!headers) {
    return [];
  }
  if (Array.isArray(headers)) {
    const byName = new Map<string, [string, string[]]>();
    for (const h of headers) {
      if (!h || typeof h.key !== 'string') continue;
      const entry = byName.get(h.key.toLowerCase()) ?? [h.key, []];
      entry[1].push(String(h.value));
      byName.set(h.key.toLowerCase(), entry);
    }
    return [...byName.values()];
  }
  return Object.entries(headers).map(([name, v]): [string, string[]] => [name, headerValues(v)]);
}

function headerValues(v: HeaderValue): string[] {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'object') return [String(v.value)];
  return [String(v)];
}

function flag(header: string, value: string): boolean {
  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
    case 'yes':
    case 'on':
      return true;
    case 'false':
    case '0':
    case 'no':
    case 'off':
      return false;
    default:
      throw new Error(`Hermaily transport: header "${header}" must be "true" or "false", got "${value}".`);
  }
}
