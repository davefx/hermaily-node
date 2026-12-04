import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { HermailyError, Hermaily, VERSION } from 'hermaily';
import { hermailyTransport, HermailyTransport } from 'hermaily/nodemailer';
import { ACCEPTED, FIXTURES, fixture } from './helpers.mjs';

const KEY = 'hm_test_0123456789';
const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
// Nodemailer 10 (the dev dependency) needs Node 20; on Node 18 only the structural suite below runs.
const nodemailer = NODE_MAJOR >= 20 ? (await import('nodemailer')).default : null;

/** A fetch that records each request and answers with `response` (202 Accepted by default). */
function recordingFetch(response = { status: 202, body: ACCEPTED }) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init, json: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { 'content-type': 'application/json', ...(response.headers ?? {}) },
    });
  };
  return { fetch, calls };
}

describe('Nodemailer transport with real Nodemailer', { skip: nodemailer ? false : 'Nodemailer 10 needs Node 20+' }, () => {
  test('maps every supported field to SendRequest', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch, lang: 'es' }));
    const html = '<p>Hi Lucía, <img src="cid:logo@acme"></p>';
    const info = await transporter.sendMail({
      from: { name: 'Acme', address: 'hello@acme.example' },
      to: ['lucia@example.com', '"Pérez, Ana" <ana@example.com>'],
      cc: 'Bob <bob@example.com>',
      bcc: 'audit@acme.example',
      replyTo: 'support@acme.example',
      subject: 'Your order is on its way',
      text: 'Hi Lucía, your order 48213 has shipped.',
      html,
      headers: {
        'X-Entity-Ref-ID': '48213',
        'X-Hermaily-Tag': ['shipping', 'es'],
        'X-Hermaily-Track-Opens': 'true',
        'X-Hermaily-Track-Clicks': 'false',
      },
      attachments: [
        { filename: 'invoice.txt', content: 'Invoice 48213' },
        { filename: 'data.bin', content: Buffer.from([0, 1, 2, 255]), contentType: 'application/octet-stream' },
        { filename: 'b64.txt', content: 'aGVsbG8=', encoding: 'base64' },
        { path: fileURLToPath(new URL('delivery.json', FIXTURES)) },
        { filename: 'logo.png', content: Buffer.from('PNG'), cid: 'logo@acme' },
      ],
      hermaily: { tags: ['es', 'orders'], metadata: { order_id: '48213' } },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.hermaily.com/v1/send');
    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
    assert.equal(headers.get('accept-language'), 'es');
    assert.deepEqual(calls[0].json, {
      from: '"Acme" <hello@acme.example>',
      to: ['lucia@example.com', '"Pérez, Ana" <ana@example.com>'],
      cc: ['"Bob" <bob@example.com>'],
      bcc: ['audit@acme.example'],
      reply_to: ['support@acme.example'],
      subject: 'Your order is on its way',
      text: 'Hi Lucía, your order 48213 has shipped.',
      html,
      attachments: [
        { filename: 'invoice.txt', content: Buffer.from('Invoice 48213').toString('base64'), content_type: 'text/plain' },
        { filename: 'data.bin', content: 'AAEC/w==', content_type: 'application/octet-stream' },
        { filename: 'b64.txt', content: 'aGVsbG8=', content_type: 'text/plain' },
        { filename: 'delivery.json', content: Buffer.from(fixture('delivery.json')).toString('base64'), content_type: 'application/json' },
        { filename: 'logo.png', content: Buffer.from('PNG').toString('base64'), content_type: 'image/png', content_id: 'logo@acme' },
      ],
      headers: { 'X-Entity-Ref-ID': '48213' },
      tags: ['shipping', 'es', 'orders'],
      metadata: { order_id: '48213' },
      track_opens: true,
      track_clicks: false,
    });

    assert.equal(info.messageId, ACCEPTED.id);
    assert.deepEqual(info.accepted, ACCEPTED.to);
    assert.deepEqual(info.rejected, []);
    assert.deepEqual(info.hermaily, ACCEPTED);
    assert.match(info.response, /^202 /);
    assert.deepEqual(info.envelope.to, ['lucia@example.com', 'ana@example.com', 'bob@example.com', 'audit@acme.example']);
  });

  test('a minimal message leaves out empty fields', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    await transporter.sendMail({ from: 'hello@acme.example', to: 'lucia@example.com', subject: 'Hi', text: 'Hello' });
    assert.deepEqual(calls[0].json, { from: 'hello@acme.example', to: ['lucia@example.com'], subject: 'Hi', text: 'Hello' });
  });

  test('stream and tracking come from the hermaily option or the X-Hermaily-* headers', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    await transporter.sendMail({
      from: 'news@acme.example',
      to: 'lucia@example.com',
      subject: 'November news',
      html: '<p>News</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
      headers: { 'X-Hermaily-Stream': 'broadcast', 'X-Hermaily-Track-Opens': 'no' },
    });
    await transporter.sendMail({
      from: 'news@acme.example',
      to: 'lucia@example.com',
      subject: 'November news',
      text: 'News',
      headers: [{ key: 'X-Hermaily-Stream', value: 'transactional' }, { key: 'X-Campaign', value: 'nov' }],
      hermaily: { stream: 'broadcast', trackOpens: true, trackClicks: true },
    });
    assert.equal(calls[0].json.stream, 'broadcast');
    assert.equal(calls[0].json.track_opens, false);
    assert.equal(calls[0].json.headers, undefined);
    assert.equal(calls[1].json.stream, 'broadcast');
    assert.equal(calls[1].json.track_opens, true);
    assert.equal(calls[1].json.track_clicks, true);
    assert.deepEqual(calls[1].json.headers, { 'X-Campaign': 'nov' });
  });

  test('In-Reply-To and References travel as headers', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    await transporter.sendMail({
      from: 'hello@acme.example',
      to: 'lucia@example.com',
      subject: 'Re: order',
      text: 'Thanks',
      inReplyTo: '<abc@example.com>',
      references: ['<abc@example.com>'],
    });
    assert.equal(calls[0].json.headers['In-Reply-To'], '<abc@example.com>');
    assert.equal(calls[0].json.headers.References, '<abc@example.com>');
  });

  test('an invalid X-Hermaily-Track-* value fails before calling the API', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    await assert.rejects(
      transporter.sendMail({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't', headers: { 'X-Hermaily-Track-Clicks': 'maybe' } }),
      /X-Hermaily-Track-Clicks/,
    );
    assert.equal(calls.length, 0);
  });

  test('parts the API cannot carry are refused instead of being dropped silently', async () => {
    const { fetch, calls } = recordingFetch();
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    const base = { from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' };
    await assert.rejects(transporter.sendMail({ ...base, icalEvent: { content: 'BEGIN:VCALENDAR' } }), /icalEvent/);
    await assert.rejects(transporter.sendMail({ ...base, amp: '<!doctype html><html ⚡4email></html>' }), /amp/);
    await assert.rejects(transporter.sendMail({ ...base, alternatives: [{ contentType: 'text/x-web-markdown', content: '**Hi**' }] }), /alternatives/);
    await assert.rejects(transporter.sendMail({ ...base, attachments: [{ raw: 'Content-Type: text/plain\r\n\r\nhi' }] }), /raw/);
    assert.equal(calls.length, 0);
  });

  test('API errors reach sendMail as HermailyError', async () => {
    const { fetch } = recordingFetch({
      status: 422,
      body: { error: { code: 'validation', message: "The sender's domain (acme.example) is not verified in this account" } },
      headers: { 'x-request-id': 'req-9' },
    });
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch }));
    const err = await transporter.sendMail({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }).catch((e) => e);
    assert.ok(err instanceof HermailyError);
    assert.equal(err.status, 422);
    assert.equal(err.code, 'validation');
    assert.equal(err.requestId, 'req-9');
  });

  test('transporter.verify() reaches the transport', async () => {
    const domain = { domain: 'acme.example', verified: true, stream: null, account_status: 'active', can_send: true };
    const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: KEY, fetch: recordingFetch({ status: 200, body: domain }).fetch }));
    assert.equal(await transporter.verify(), true);
  });

  test('works with the callback API', async () => {
    const { fetch } = recordingFetch();
    const transporter = nodemailer.createTransport(new HermailyTransport({ apiKey: KEY, fetch }));
    const info = await new Promise((resolve, reject) =>
      transporter.sendMail({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }, (err, i) => (err ? reject(err) : resolve(i))),
    );
    assert.equal(info.messageId, ACCEPTED.id);
  });
});

describe('Nodemailer transport (structural, any Node version)', () => {
  // The shape Nodemailer 6 to 10 hand to a transport after mail.normalize(): parsed addresses, text bodies,
  // Buffer attachments already in base64.
  function fakeMail(data) {
    return {
      data,
      message: { getEnvelope: () => ({ from: 'hello@acme.example', to: ['lucia@example.com'] }) },
      normalize(cb) {
        setImmediate(() => cb(null, { ...data, envelope: this.message.getEnvelope(), normalizedHeaders: {} }));
      },
    };
  }

  test('name, version and the mapping of a normalized message', async () => {
    const { fetch, calls } = recordingFetch();
    const transport = hermailyTransport({ apiKey: KEY, fetch });
    assert.equal(transport.name, 'Hermaily');
    assert.equal(transport.version, VERSION);
    const info = await new Promise((resolve, reject) =>
      transport.send(
        fakeMail({
          from: { name: 'Acme', address: 'hello@acme.example' },
          to: [{ name: '', address: 'lucia@example.com' }, { name: 'Say "hi"', address: 'x@example.com' }],
          subject: 'Hi',
          text: 'Hello',
          attachments: [{ filename: 'a.txt', content: 'aGk=', encoding: 'base64', contentType: 'text/plain' }],
          hermaily: { tags: ['welcome'] },
        }),
        (err, i) => (err ? reject(err) : resolve(i)),
      ),
    );
    assert.deepEqual(calls[0].json, {
      from: '"Acme" <hello@acme.example>',
      to: ['lucia@example.com', '"Say \\"hi\\"" <x@example.com>'],
      subject: 'Hi',
      text: 'Hello',
      attachments: [{ filename: 'a.txt', content: 'aGk=', content_type: 'text/plain' }],
      tags: ['welcome'],
    });
    assert.equal(info.messageId, ACCEPTED.id);
  });

  test('reuses a Hermaily client passed as client', async () => {
    const { fetch, calls } = recordingFetch();
    const client = new Hermaily({ apiKey: KEY, fetch, baseUrl: 'https://eu.example.test' });
    const transport = hermailyTransport({ client });
    await new Promise((resolve, reject) =>
      transport.send(fakeMail({ from: { name: '', address: 'a@acme.example' }, to: [{ name: '', address: 'b@example.com' }], subject: 's', text: 't' }), (e, i) =>
        e ? reject(e) : resolve(i),
      ),
    );
    assert.equal(calls[0].url, 'https://eu.example.test/v1/send');
  });

  test('verify() checks GET /v1/domain: true when the key can send', async () => {
    const domain = { domain: 'acme.example', verified: true, stream: null, account_status: 'active', can_send: true };
    const { fetch, calls } = recordingFetch({ status: 200, body: domain });
    const transport = hermailyTransport({ apiKey: KEY, fetch });
    assert.equal(await transport.verify(), true);
    assert.equal(calls[0].url, 'https://api.hermaily.com/v1/domain');
    assert.equal(calls[0].init.method, 'GET');
    // callback style, as Nodemailer may call it
    assert.equal(await new Promise((resolve, reject) => transport.verify((e, ok) => (e ? reject(e) : resolve(ok)))), true);
  });

  test('verify() explains why a key cannot send', async () => {
    const pending = { domain: 'acme.example', verified: false, stream: null, account_status: 'pending', can_send: false };
    const transport = hermailyTransport({ apiKey: KEY, fetch: recordingFetch({ status: 200, body: pending }).fetch });
    await assert.rejects(transport.verify(), (e) => {
      assert.match(e.message, /acme\.example/);
      assert.match(e.message, /not verified/);
      assert.match(e.message, /pending/);
      return true;
    });
    const bad = hermailyTransport({
      apiKey: KEY,
      fetch: recordingFetch({ status: 401, body: { error: { code: 'unauthorized', message: 'Invalid API key' } } }).fetch,
    });
    await assert.rejects(bad.verify(), HermailyError);
  });

  test('needs an apiKey or a client', () => {
    assert.throws(() => hermailyTransport({}), TypeError);
  });
});
