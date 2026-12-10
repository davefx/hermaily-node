# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `HermailyError.retryAfter`: the seconds of the `Retry-After` header that Hermaily sends with every `429`
  `rate_limited`, or `null`.

### Fixed

- The README said that `rate_limited` comes without a `Retry-After` header; it always carries one.

## [0.1.0] - 2026-12-04

### Added

- `Hermaily` client for the native API: `send()` (`POST /v1/send`), `sendBatch()` (`POST /v1/send/batch`, up to
  500 messages, with `isBatchError()`), `getMessage()` (`GET /v1/messages/{id}`), `getDomain()` (`GET /v1/domain`)
  and `upsertContact()` (`POST /v1/contacts`), with types for every request and answer of the contract.
- Options `apiKey`, `baseUrl`, `lang` (`en` or `es` error messages, sent as `Accept-Language`), `fetch` and
  `timeoutMs`; per-call `signal` and `timeoutMs`.
- `HermailyError` with `status`, `code`, `message`, `requestId` (`x-request-id`) and `body`, and
  `HermailyConnectionError` for network failures and timeouts.
- Webhooks: `verifyWebhook()`, `verifyWebhookSignature()` (`X-Hermaily-Signature`, constant-time comparison,
  timestamp tolerance), `parseWebhookEvent()` with a typed `WebhookEvent`, and `signWebhook()` for tests.
- `hermaily/nodemailer`: a Nodemailer transport that sends through the API, mapping from, to, cc, bcc, reply-to,
  subject, text, HTML, attachments, inline images (`cid`), headers, tags, metadata, stream and open/click tracking;
  `verify()` checks the key with `GET /v1/domain`.
- ESM and CommonJS builds with type declarations; Node.js 18 or later; no runtime dependencies.
