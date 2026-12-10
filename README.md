# Hermaily for Node.js

Official Node.js and TypeScript client for [Hermaily](https://hermaily.com), transactional and broadcast email hosted
in the European Union.

- `Hermaily` calls the native API (`https://api.hermaily.com/v1`): send one message or a batch, follow a message,
  check the key's domain and add contacts with proof of consent.
- `verifyWebhook()` checks the `X-Hermaily-Signature` of a webhook and reads the event.
- `hermaily/nodemailer` is a Nodemailer transport that sends through the API instead of SMTP.

Written in TypeScript, with ESM and CommonJS builds and no runtime dependencies (it uses the global `fetch`).

[Leer en español](README.es.md)

## Requirements

- Node.js 18 or later
- A Hermaily API key (`hm_...`) for a verified domain: https://app.hermaily.com/api-keys
- Nodemailer 6 or later, only if you use the Nodemailer transport

## Install

```bash
npm install hermaily
```

## Send a message

```js
import { Hermaily } from 'hermaily';

const hermaily = new Hermaily({ apiKey: process.env.HERMAILY_API_KEY });

const sent = await hermaily.send({
  from: 'Acme <hello@acme.example>',
  to: ['lucia@example.com'],
  subject: 'Your order is on its way',
  html: '<p>Hi Lucía, your order 48213 has shipped.</p>',
  text: 'Hi Lucía, your order 48213 has shipped.',
  tags: ['shipping'],
  metadata: { order_id: '48213' },
});

console.log(sent.id, sent.status); // "0b5e0bd8-...", "queued"
```

With CommonJS: `const { Hermaily } = require('hermaily');`.

The request is the API's own `SendRequest`, with the same field names (see https://hermaily.com/openapi.yaml):
`from`, `to`, `cc`, `bcc`, `reply_to`, `subject`, `html`, `text`, `headers`, `attachments` (`filename`, base64
`content`, `content_type`, `content_id` for inline images), `tags` (up to 10), `metadata`, `stream`
(`transactional` or `broadcast`), `track_opens` and `track_clicks`. Addresses can be a string, a comma-separated
string or an array, and `Name <email>` is accepted.

A resolved `send()` means accepted, not delivered. `status` is `queued` (it will be sent), `held` (a broadcast held
for manual review) or `suppressed` (every recipient is on the suppression list, so nothing is sent). Follow the
message with `getMessage()` or with webhooks.

### Other operations

```js
// Up to 500 messages; one result per message, in order. The call succeeds even if some entries failed.
import { isBatchError } from 'hermaily';

const { data } = await hermaily.sendBatch([message1, message2]);
for (const entry of data) {
  if (isBatchError(entry)) console.error(entry.error.code, entry.error.message);
  else console.log(entry.id);
}

// Status of a message and every event recorded for it (delivery, bounce, open, click...)
const message = await hermaily.getMessage(sent.id);
console.log(message.status, message.events);

// The key's domain, whether it is verified and whether the account can send
const domain = await hermaily.getDomain(); // { domain, verified, stream, account_status, can_send }

// Add or update a contact, with proof of consent
const contact = await hermaily.upsertContact({
  email: 'lucia@example.com',
  first_name: 'Lucía',
  list_ids: ['5d9a3c1e-...'],
  consent_text: 'I want to receive the monthly newsletter',
  consent_ip: '203.0.113.7',
  consent_source: 'signup-form',
});
```

| Method | Endpoint |
| --- | --- |
| `send(message)` | `POST /v1/send` |
| `sendBatch(messages)` | `POST /v1/send/batch` |
| `getMessage(id)` | `GET /v1/messages/{id}` |
| `getDomain()` | `GET /v1/domain` |
| `upsertContact(contact)` | `POST /v1/contacts` |

Every method takes an optional last argument `{ signal, timeoutMs }`: an `AbortSignal` to cancel the request and a
timeout for that call only.

### Options

```js
new Hermaily({
  apiKey: process.env.HERMAILY_API_KEY, // required
  lang: 'es',          // language of API error messages: 'en' (default) or 'es'
  timeoutMs: 10_000,   // default 30000; 0 waits forever
  baseUrl: 'https://api.hermaily.com', // default
  fetch: myFetch,      // default the global fetch
});
```

The key goes in `Authorization: Bearer`. The client sends `User-Agent: hermaily-node/<version>`.

## Errors

When the API answers with an error, the promise rejects with `HermailyError`:

```js
import { HermailyError } from 'hermaily';

try {
  await hermaily.send(message);
} catch (err) {
  if (err instanceof HermailyError) {
    console.error(err.status, err.code, err.message, err.requestId);
  }
  throw err;
}
```

| Property | |
| --- | --- |
| `status` | HTTP status (`0` if there was no answer) |
| `code` | `unauthorized`, `forbidden`, `not_found`, `validation`, `conflict`, `rate_limited`, `quota_exceeded`, `internal`, or `null` |
| `message` | Hermaily's message, in the language set with `lang` |
| `requestId` | the `x-request-id` of the answer, if present; quote it when asking for support |
| `retryAfter` | seconds to wait before retrying (the `Retry-After` header of a `429`), or `null` |
| `body` | the answer, as JSON or text |

Write your code against `code`, not against the text. `code` is `null` when the answer did not carry Hermaily's
error object: a body the API cannot parse is rejected with `400`, `415` or `422` and a plain-text explanation, which
ends up in `message`.

`HermailyConnectionError` (a subclass, with `status` `0`) means there was no answer: network or DNS failure, or
`timeoutMs` reached (`timedOut` is `true`). The original error is in `cause`. A request cancelled with your own
`AbortSignal` rejects with that signal's reason instead.

The client does not retry. `rate_limited` (HTTP 429) is the plan's per-minute limit (or, during a new account's
warm-up, its daily limit) and comes with a `Retry-After` header giving the seconds to wait, available as
`err.retryAfter`. `internal` is safe to retry. The guide
[Idempotent email sending and safe retries](https://hermaily.com/guides/idempotency-and-retries/) shows how to retry without
sending twice.

## Nodemailer

If your code already uses Nodemailer, swap the transport and keep the rest:

```js
import nodemailer from 'nodemailer';
import { hermailyTransport } from 'hermaily/nodemailer';

const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: process.env.HERMAILY_API_KEY }));

const info = await transporter.sendMail({
  from: '"Acme" <hello@acme.example>',
  to: 'lucia@example.com',
  subject: 'Your order is on its way',
  html: '<p>Hi Lucía, your order 48213 has shipped.</p>',
  hermaily: { tags: ['shipping'], metadata: { order_id: '48213' } },
});

console.log(info.messageId); // Hermaily's message id
```

`hermailyTransport()` takes the same options as `new Hermaily()`, or `{ client }` to reuse a client.
`transporter.verify()` calls `GET /v1/domain` and fails with the reason if the key cannot send yet.

| Nodemailer option | Hermaily field |
| --- | --- |
| `from`, `to`, `cc`, `bcc`, `replyTo` | `from`, `to`, `cc`, `bcc`, `reply_to` |
| `subject`, `text`, `html` | `subject`, `text`, `html` |
| `attachments` (`content`, `path`, `href`) | `attachments[]` with `filename`, base64 `content` and `content_type` |
| attachments with `cid` | the same, plus `content_id` (reference it as `cid:...`) |
| `headers`, `inReplyTo`, `references`, `list` | `headers` |
| header `X-Hermaily-Tag` (one or more) and `hermaily.tags` | `tags` (in that order, duplicates removed) |
| `hermaily.metadata` | `metadata` |
| header `X-Hermaily-Stream` or `hermaily.stream` | `stream` |
| headers `X-Hermaily-Track-Opens` / `X-Hermaily-Track-Clicks: true\|false`, or `hermaily.trackOpens` / `hermaily.trackClicks` | `track_opens` / `track_clicks` |

`info.messageId` is Hermaily's message id, and `info.hermaily` the API's answer (with its `status`). Errors reach
`sendMail()` as `HermailyError`. The API cannot carry `icalEvent`, `amp`, `watchHtml`, `alternatives` or `raw`
content, so the transport refuses those messages instead of dropping parts of them; send them over SMTP.

In TypeScript, `hermaily` is not one of Nodemailer's options. Type the message as
`SendMailOptions & HermailyMailOptions` (from `hermaily/nodemailer`), or use the `X-Hermaily-*` headers.

### Or SMTP

Nodemailer can also send through Hermaily's SMTP relay, with no extra package:

```js
const transporter = nodemailer.createTransport({
  host: 'smtp.hermaily.com',
  port: 587,        // STARTTLS; or 465 with secure: true
  secure: false,
  auth: { user: 'apikey', pass: process.env.HERMAILY_API_KEY },
});
```

Over SMTP, add an `X-Hermaily-Tag` header per tag and `X-Hermaily-Stream: broadcast` for the broadcast stream. The
SMTP relay has no metadata field and does not rewrite links (no click tracking); use the API for those.

## Webhooks

Hermaily signs every webhook with `X-Hermaily-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>." + body)>`.
`verifyWebhook()` checks it over the raw body in constant time, rejects signatures older than 5 minutes (configurable
with `toleranceSec`; `0` disables the check) and returns the event. Every webhook format carries this header, so
`verifyWebhookSignature()` works whichever format you chose in the dashboard; `verifyWebhook()` and
`parseWebhookEvent()` read the native format.

The signature covers the exact bytes received: read the body raw, never parse it and serialize it again.

**Express**

```js
import express from 'express';
import { verifyWebhook, WebhookSignatureError } from 'hermaily';

const app = express();

app.post('/webhooks/hermaily', express.raw({ type: 'application/json' }), (req, res) => {
  let event;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.HERMAILY_WEBHOOK_SECRET);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return res.sendStatus(401);
    throw err;
  }

  if (event.type === 'bounce') {
    // event.recipient, event.data.diagnostic, event.message.metadata.order_id ...
  }
  res.sendStatus(204);
});
```

**Next.js (App Router)**

```ts
// app/api/webhooks/hermaily/route.ts
import { verifyWebhook, WebhookSignatureError } from 'hermaily';

export async function POST(request: Request) {
  const body = await request.text();
  try {
    const event = verifyWebhook(body, request.headers, process.env.HERMAILY_WEBHOOK_SECRET!);
    // ...
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response(null, { status: 401 });
    throw err;
  }
  return new Response(null, { status: 204 });
}
```

The headers argument can be a Fetch `Headers` object, Node's `req.headers`, any plain object (looked up without
regard to case) or the header value itself. The raw body can be a string, a `Buffer` or a `Uint8Array`. The webhook
helpers use `node:crypto`, so in Next.js keep the route on the Node.js runtime (the default).

| Function | |
| --- | --- |
| `verifyWebhook(rawBody, headers, secret, { toleranceSec })` | verifies, then parses; returns a `WebhookEvent` |
| `verifyWebhookSignature(rawBody, signatureHeader, secret, { toleranceSec })` | only the signature, any format |
| `parseWebhookEvent(rawBody)` | only parses the native format |
| `signWebhook(rawBody, secret, timestamp?)` | the header Hermaily would send, to test your endpoint |

An invalid signature throws `WebhookSignatureError` (answer `401`); a signed body that is not a native event throws
`WebhookPayloadError`.

A `WebhookEvent` has `id`, `type`, `occurred_at`, `recipient`, `data` (type-dependent details: `smtp_response`,
`diagnostic`, `url`...) and `message` (`id`, `from`, `to`, `subject`, `tags`, `metadata`, `stream`). Event types:
`send`, `delivery`, `delivery_delay`, `bounce`, `complaint`, `reject`, `open`, `click`, `rendering_failure`,
`unsubscribe` (exported as `EVENT_TYPES`). Delivery is at least once: use `event.id` to discard duplicates. Any
`2xx` within 10 seconds counts as delivered; anything else is retried with exponential backoff for about a day and a
half.

## Development

```bash
npm install
npm test           # build, type tests (ESM and CommonJS users) and node:test suites
npm run typecheck  # tsc on the sources
node scripts/check-pack.cjs  # what npm would publish
```

## License

MIT. See [LICENSE](LICENSE).
