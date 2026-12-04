// Vectors computed independently with openssl, exactly as Hermaily signs (hermaily src/webhooks_out.rs, sign()):
//   printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET"
// The body is test/fixtures/delivery.json, byte for byte the same file as hermaily-php tests/Fixtures/delivery.json,
// so both libraries are checked against the same signature.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyWebhook,
  verifyWebhookSignature,
  parseWebhookEvent,
  signWebhook,
  WebhookSignatureError,
  WebhookPayloadError,
  WEBHOOK_SIGNATURE_HEADER,
  EVENT_TYPES,
} from 'hermaily';
import { fixture } from './helpers.mjs';

const SECRET = 'hmwh_test_secret';
const T = 1763721723;
const DELIVERY_SIG = '14afe491d00c29bbc72cd82c46752623c6d7f62417883292558f5d930edea812';
const HEADER = `t=${T},v1=${DELIVERY_SIG}`;
const body = fixture('delivery.json');

describe('verifyWebhookSignature', () => {
  test('accepts the signature Hermaily computes', () => {
    verifyWebhookSignature(body, HEADER, SECRET, { now: T });
    verifyWebhookSignature(body, HEADER, SECRET, { now: T + 10 });
  });

  test('accepts the vector of the server test (hermaily_signature_verifiable in src/webhooks_out.rs)', () => {
    verifyWebhookSignature(
      '{"a":1}',
      't=1763721723,v1=75986bced284653d47ce611276e19d005be81f565dfaf3bba0382f60b47353a7',
      'secreto',
      { now: 1763721723 },
    );
  });

  test('accepts the raw body as a Buffer or a Uint8Array', () => {
    verifyWebhookSignature(Buffer.from(body, 'utf8'), HEADER, SECRET, { now: T });
    verifyWebhookSignature(new TextEncoder().encode(body), HEADER, SECRET, { now: T });
  });

  test('tolerates spaces and extra parts in the header', () => {
    verifyWebhookSignature(body, ` t=${T} , v0=abc , v1=${DELIVERY_SIG} `, SECRET, { now: T });
  });

  test('accepts the header if any of several v1 signatures matches (secret rotation)', () => {
    verifyWebhookSignature(body, `t=${T},v1=${'0'.repeat(64)},v1=${DELIVERY_SIG}`, SECRET, { now: T });
  });

  const invalid = [
    ['empty header', '', /missing or malformed/],
    ['no timestamp', `v1=${DELIVERY_SIG}`, /missing or malformed/],
    ['no v1', `t=${T}`, /missing or malformed/],
    ['bad timestamp', `t=abc,v1=${DELIVERY_SIG}`, /missing or malformed/],
    ['negative timestamp', `t=-${T},v1=${DELIVERY_SIG}`, /missing or malformed/],
    ['wrong signature', `t=${T},v1=${'0'.repeat(64)}`, /does not match/],
    ['short signature', `t=${T},v1=abc`, /does not match/],
    ['uppercase hex', `t=${T},v1=${DELIVERY_SIG.toUpperCase()}`, /does not match/],
    ['other timestamp', `t=${T + 1},v1=${DELIVERY_SIG}`, /does not match/],
  ];
  for (const [name, header, message] of invalid) {
    test(`rejects: ${name}`, () => {
      assert.throws(() => verifyWebhookSignature(body, header, SECRET, { now: T }), (e) => {
        assert.ok(e instanceof WebhookSignatureError);
        assert.match(e.message, message);
        return true;
      });
    });
  }

  test('rejects a tampered body', () => {
    assert.throws(
      () => verifyWebhookSignature(body.replace('delivery', 'bounce'), HEADER, SECRET, { now: T }),
      WebhookSignatureError,
    );
    assert.throws(() => verifyWebhookSignature(`${body}\n`, HEADER, SECRET, { now: T }), WebhookSignatureError);
  });

  test('rejects a body that was parsed and serialized again', () => {
    const reserialized = JSON.stringify(JSON.parse(body), null, 2);
    assert.throws(() => verifyWebhookSignature(reserialized, HEADER, SECRET, { now: T }), WebhookSignatureError);
  });

  test('rejects the wrong secret', () => {
    assert.throws(() => verifyWebhookSignature(body, HEADER, 'hmwh_other', { now: T }), /does not match/);
  });

  test('rejects signatures outside the 5 minute window, both ways', () => {
    verifyWebhookSignature(body, HEADER, SECRET, { now: T + 300 });
    verifyWebhookSignature(body, HEADER, SECRET, { now: T - 300 });
    assert.throws(() => verifyWebhookSignature(body, HEADER, SECRET, { now: T + 301 }), /tolerance/);
    assert.throws(() => verifyWebhookSignature(body, HEADER, SECRET, { now: T - 301 }), /tolerance/);
    assert.throws(() => verifyWebhookSignature(body, HEADER, SECRET, { now: T + 3600 }), WebhookSignatureError);
  });

  test('toleranceSec changes the window and 0 disables it', () => {
    assert.throws(() => verifyWebhookSignature(body, HEADER, SECRET, { now: T + 11, toleranceSec: 10 }), /tolerance/);
    verifyWebhookSignature(body, HEADER, SECRET, { now: T + 86400 * 365, toleranceSec: 0 });
  });

  test('uses the current time by default', () => {
    verifyWebhookSignature('{}', signWebhook('{}', SECRET), SECRET);
    const old = signWebhook('{}', SECRET, Math.floor(Date.now() / 1000) - 3600);
    assert.throws(() => verifyWebhookSignature('{}', old, SECRET), /tolerance/);
  });

  test('an empty secret is a programming error, not an invalid signature', () => {
    assert.throws(() => verifyWebhookSignature(body, HEADER, '', { now: T }), TypeError);
  });
});

describe('signWebhook', () => {
  test('builds the header Hermaily would send', () => {
    assert.equal(signWebhook(body, SECRET, T), HEADER);
    assert.equal(WEBHOOK_SIGNATURE_HEADER, 'X-Hermaily-Signature');
  });
});

describe('parseWebhookEvent', () => {
  test('reads the native format', () => {
    const event = parseWebhookEvent(body);
    assert.equal(event.id, '91342');
    assert.equal(event.type, 'delivery');
    assert.equal(event.occurred_at, '2026-11-21T10:42:03.120Z');
    assert.equal(event.recipient, 'lucia@example.com');
    assert.equal(event.message.id, '0b5e0bd8-61c8-4c4c-9f8f-2d1f1d8e9d11');
    assert.equal(event.message.from, 'Acme <hello@acme.example>');
    assert.deepEqual(event.message.to, ['lucia@example.com']);
    assert.equal(event.message.subject, 'Your order is on its way');
    assert.equal(event.message.stream, 'transactional');
    assert.deepEqual(event.message.metadata, { order_id: '48213' });
    assert.equal(event.data.smtp_response, '250 2.0.0 OK');
    assert.equal(event.data.processing_ms, 1840);
  });

  test('fills message.tags from the deprecated message.tag when tags is missing', () => {
    // The fixture predates "tags": it only has "tag": "shipping".
    assert.deepEqual(parseWebhookEvent(body).message.tags, ['shipping']);
    assert.equal(parseWebhookEvent(body).message.tag, 'shipping');
  });

  test('keeps message.tags as sent', () => {
    const e = JSON.parse(body);
    e.message.tags = ['shipping', 'es'];
    assert.deepEqual(parseWebhookEvent(JSON.stringify(e)).message.tags, ['shipping', 'es']);
  });

  test('fills in missing optional parts so handlers do not need to check them', () => {
    const event = parseWebhookEvent('{"id":"1","type":"open","occurred_at":"2026-11-21T10:42:03Z"}');
    assert.deepEqual(event.message, { id: '', from: '', to: [], subject: '', tags: [], tag: null, metadata: {}, stream: '' });
    assert.equal(event.recipient, null);
    assert.deepEqual(event.data, {});
  });

  test('accepts a Buffer and an event type this version does not know', () => {
    const event = parseWebhookEvent(Buffer.from('{"id":"1","type":"future_type","occurred_at":"2026-11-21T10:42:03Z"}'));
    assert.equal(event.type, 'future_type');
    assert.ok(!EVENT_TYPES.includes(event.type));
  });

  const bad = [
    ['not JSON', 'nope', /not valid JSON/],
    ['an array', '[]', /not a JSON object/],
    ['null', 'null', /not a JSON object/],
    ['no id', '{"type":"open","occurred_at":"2026-11-21T10:42:03Z"}', /lacks "id", "type" or "occurred_at"/],
    ['numeric id', '{"id":1,"type":"open","occurred_at":"2026-11-21T10:42:03Z"}', /lacks "id", "type" or "occurred_at"/],
    ['bad date', '{"id":"1","type":"open","occurred_at":"yesterday"}', /not a valid date/],
    ['bad message', '{"id":"1","type":"open","occurred_at":"2026-11-21T10:42:03Z","message":"x"}', /invalid "message"/],
    ['bad recipient', '{"id":"1","type":"open","occurred_at":"2026-11-21T10:42:03Z","recipient":3}', /invalid "message", "recipient" or "data"/],
    ['bad data', '{"id":"1","type":"open","occurred_at":"2026-11-21T10:42:03Z","data":[]}', /invalid "message", "recipient" or "data"/],
  ];
  for (const [name, payload, message] of bad) {
    test(`rejects ${name}`, () => {
      assert.throws(() => parseWebhookEvent(payload), (e) => {
        assert.ok(e instanceof WebhookPayloadError);
        assert.match(e.message, message);
        return true;
      });
    });
  }

  test('EVENT_TYPES lists the types of the contract', () => {
    assert.deepEqual(EVENT_TYPES, [
      'send', 'delivery', 'delivery_delay', 'bounce', 'complaint', 'reject', 'open', 'click', 'rendering_failure', 'unsubscribe',
    ]);
  });
});

describe('verifyWebhook (verify, then parse)', () => {
  test('takes the header from a Fetch Headers object (Next.js, Hono, Workers)', () => {
    const headers = new Headers({ 'X-Hermaily-Signature': HEADER, 'Content-Type': 'application/json' });
    const event = verifyWebhook(body, headers, SECRET, { now: T });
    assert.equal(event.id, '91342');
  });

  test('takes the header from Node request headers (lowercase keys, Express, http)', () => {
    const event = verifyWebhook(Buffer.from(body), { 'x-hermaily-signature': HEADER }, SECRET, { now: T });
    assert.equal(event.type, 'delivery');
  });

  test('looks the header up case-insensitively in a plain object, and accepts an array value', () => {
    verifyWebhook(body, { 'X-Hermaily-Signature': HEADER }, SECRET, { now: T });
    verifyWebhook(body, { 'x-hermaily-signature': [HEADER] }, SECRET, { now: T });
  });

  test('takes the header value itself as a string', () => {
    assert.equal(verifyWebhook(body, HEADER, SECRET, { now: T }).id, '91342');
  });

  test('a missing header is an invalid signature', () => {
    assert.throws(() => verifyWebhook(body, {}, SECRET, { now: T }), WebhookSignatureError);
    assert.throws(() => verifyWebhook(body, new Headers(), SECRET, { now: T }), WebhookSignatureError);
  });

  test('checks the signature before parsing', () => {
    assert.throws(() => verifyWebhook('nope', `t=${T},v1=${'0'.repeat(64)}`, SECRET, { now: T }), WebhookSignatureError);
  });

  test('a validly signed body that is not an event is a payload error', () => {
    const header = signWebhook('[]', SECRET, T);
    assert.throws(() => verifyWebhook('[]', header, SECRET, { now: T }), WebhookPayloadError);
  });

  test('rejects tampered, expired and wrongly keyed deliveries', () => {
    assert.throws(() => verifyWebhook(body.replace('48213', '48214'), HEADER, SECRET, { now: T }), WebhookSignatureError);
    assert.throws(() => verifyWebhook(body, HEADER, SECRET, { now: T + 301 }), WebhookSignatureError);
    assert.throws(() => verifyWebhook(body, HEADER, 'hmwh_other', { now: T }), WebhookSignatureError);
  });
});
