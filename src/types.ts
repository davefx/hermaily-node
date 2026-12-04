// Types of Hermaily's public API, as published in https://hermaily.com/openapi.yaml.
// Field names are the API's own (snake_case): what you pass is the JSON body, what you get is the JSON answer.

/** One address, a comma-separated string, or a list. `Name <email>` is accepted. */
export type Addresses = string | string[];

export interface Attachment {
  filename: string;
  /** File contents in base64. */
  content: string;
  /** MIME type. Guessed from the file extension when missing. */
  content_type?: string;
  /** With a Content-ID the file is embedded inline; reference it from the HTML as `cid:<content_id>`. */
  content_id?: string;
}

export type Stream = 'transactional' | 'broadcast';

/** Body of `POST /v1/send` (and each entry of `POST /v1/send/batch`). */
export interface SendRequest {
  /** Sender, on a domain verified in your account, for example `Acme <hello@acme.example>`. */
  from: string;
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
  reply_to?: Addresses;
  subject: string;
  /** HTML body. Send `html`, `text` or both. */
  html?: string;
  /** Plain-text body. */
  text?: string;
  /** Extra headers for the message. */
  headers?: Record<string, string>;
  attachments?: Attachment[];
  /** Up to 10 tags, each up to 128 characters. Trimmed, empty ones ignored, duplicates removed. */
  tags?: string[];
  /** @deprecated Use `tags`. If both are sent they are merged, `tag` first. */
  tag?: string;
  /** Your own data. It comes back in every webhook for the message, as `message.metadata`. */
  metadata?: Record<string, unknown>;
  /**
   * Sending stream (default `transactional`). Synonyms accepted by the API: `outbound`, `tx` (transactional) and
   * `broadcasts`, `bulk`, `marketing` (broadcast).
   */
  stream?: Stream | 'outbound' | 'tx' | 'broadcasts' | 'bulk' | 'marketing';
  /** Track opens for this message. Defaults to the sending domain's setting. */
  track_opens?: boolean;
  /** Rewrite links to track clicks. Defaults to the sending domain's setting. */
  track_clicks?: boolean;
}

/**
 * `queued`: will be sent. `held`: a broadcast message with links to domains on blocklists, held for manual
 * review. `suppressed`: every recipient is on the suppression list; nothing is sent.
 */
export type AcceptedStatus = 'queued' | 'held' | 'suppressed';

/** Answer of `POST /v1/send` (`202`): accepted, not delivered. */
export interface Accepted {
  id: string;
  to: string[];
  submitted_at: string;
  status: AcceptedStatus;
}

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'internal';

/** The error object of the native endpoints: `{"error": {"code", "message"}}`. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    /** Human-readable, in the language asked for with `lang`. */
    message: string;
  };
}

/** Answer of `POST /v1/send/batch`: one entry per message, in request order. */
export interface BatchResult {
  data: Array<Accepted | ErrorBody>;
}

export type MessageStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'deferred'
  | 'delivered'
  | 'held'
  | 'suppressed'
  | 'rejected'
  | 'failed'
  | 'bounced'
  | 'complained';

export type EventType =
  | 'send'
  | 'delivery'
  | 'delivery_delay'
  | 'bounce'
  | 'complaint'
  | 'reject'
  | 'open'
  | 'click'
  | 'rendering_failure'
  | 'unsubscribe';

/**
 * Details that depend on the event type. Common keys: `smtp_response`, `remote_mta_ip` (delivery);
 * `bounce_type`, `bounce_subtype`, `diagnostic`, `status` (bounce); `feedback_type` (complaint); `delay_type`,
 * `diagnostic` (delivery_delay); `reason` (reject); `url` (click); `user_agent`, `ip` (open, click); `machine`
 * (open). Webhooks also include `first` (first open or click) and `permanent` (bounces).
 */
export type EventData = Record<string, unknown>;

export interface MessageEvent {
  type: EventType;
  recipient: string | null;
  occurred_at: string;
  data: EventData;
}

/** Answer of `GET /v1/messages/{id}`. */
export interface Message {
  id: string;
  stream: Stream;
  from: string;
  to: string[];
  subject: string;
  status: MessageStatus;
  /** The message's tags, in order (empty if none). */
  tags?: string[];
  /** @deprecated The first tag, or `null`. Use `tags`. */
  tag?: string | null;
  created_at: string;
  sent_at?: string | null;
  open_count: number;
  click_count: number;
  /** Why a `queued` message is still waiting (`daily_limit` on the free plan), or `null`. */
  queue_reason?: 'daily_limit' | null;
  /** Every event recorded for the message, oldest first. */
  events: MessageEvent[];
}

export type AccountStatus = 'pending' | 'active' | 'paused' | 'suspended' | 'closed';

/** Answer of `GET /v1/domain`: the key's domain and whether it can send. */
export interface KeyDomain {
  domain: string;
  verified: boolean;
  /** Stream the key is restricted to, or `null` if it can use both. */
  stream: Stream | null;
  account_status: AccountStatus;
  /** `true` when the domain is verified and the account can send. */
  can_send: boolean;
}

/** Body of `POST /v1/contacts`. */
export interface ContactRequest {
  email: string;
  first_name?: string;
  last_name?: string;
  /** Custom fields, usable as variables in campaigns. Values are stored as text. */
  attributes?: Record<string, unknown>;
  /** Lists of your account to add the contact to. */
  list_ids?: string[];
  /** The exact text the person agreed to (proof of consent). Required. */
  consent_text: string;
  /** IP address from which consent was given. */
  consent_ip?: string;
  /** When consent was given (date-time). Defaults to now. */
  consent_at?: string;
  /** Where it was collected, for example `signup-form`. Defaults to `api`. */
  consent_source?: string;
}

/** Answer of `POST /v1/contacts` (`201`). */
export interface ContactCreated {
  id: string;
}
