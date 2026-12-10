import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Hermaily, HermailyError, HermailyConnectionError, isBatchError, VERSION } from 'hermaily';
import { fakeApi, ACCEPTED } from './helpers.mjs';

const KEY = 'hm_test_0123456789';

describe('Hermaily client: request shape', () => {
  let api;
  before(async () => {
    api = await fakeApi([{ status: 202, body: ACCEPTED }]);
  });
  after(() => api.close());

  test('send() posts the SendRequest to /v1/send with Bearer auth and JSON', async () => {
    const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
    const message = {
      from: 'Acme <hello@acme.example>',
      to: ['lucia@example.com'],
      cc: 'ana@example.com',
      reply_to: 'support@acme.example',
      subject: 'Your order is on its way',
      html: '<p>Hi Lucía, your order 48213 has shipped.</p>',
      text: 'Hi Lucía, your order 48213 has shipped.',
      tags: ['shipping', 'es'],
      metadata: { order_id: '48213' },
      headers: { 'X-Entity-Ref-ID': '48213' },
      attachments: [{ filename: 'a.txt', content: 'aGVsbG8=', content_type: 'text/plain' }],
      stream: 'transactional',
      track_opens: true,
      track_clicks: false,
    };
    const res = await client.send(message);

    assert.deepEqual(res, ACCEPTED);
    const req = api.requests.at(-1);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/send');
    assert.equal(req.headers.authorization, `Bearer ${KEY}`);
    assert.equal(req.headers['content-type'], 'application/json');
    assert.equal(req.headers.accept, 'application/json');
    assert.equal(req.headers['accept-language'], 'en');
    assert.equal(req.headers['user-agent'], `hermaily-node/${VERSION}`);
    assert.deepEqual(req.json, message);
  });

  test('lang: "es" asks for Spanish error messages', async () => {
    const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl, lang: 'es' });
    await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 'x', text: 'y' });
    assert.equal(api.requests.at(-1).headers['accept-language'], 'es');
  });

  test('a trailing slash in baseUrl is ignored', async () => {
    const client = new Hermaily({ apiKey: KEY, baseUrl: `${api.baseUrl}/` });
    await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 'x', text: 'y' });
    assert.equal(api.requests.at(-1).url, '/v1/send');
  });
});

describe('Hermaily client: every /v1 operation', () => {
  test('sendBatch() posts an array to /v1/send/batch and returns one entry per message', async () => {
    const error = { error: { code: 'validation', message: 'Subject is empty' } };
    const api = await fakeApi([{ status: 200, body: { data: [ACCEPTED, error] } }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const batch = [
        { from: 'a@acme.example', to: 'b@example.com', subject: 'one', text: '1' },
        { from: 'a@acme.example', to: 'c@example.com', subject: '', text: '2' },
      ];
      const res = await client.sendBatch(batch);

      const req = api.requests[0];
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/send/batch');
      assert.equal(req.headers.authorization, `Bearer ${KEY}`);
      assert.deepEqual(req.json, batch);
      assert.deepEqual(res, { data: [ACCEPTED, error] });
      assert.equal(isBatchError(res.data[0]), false);
      assert.equal(isBatchError(res.data[1]), true);
    } finally {
      await api.close();
    }
  });

  test('sendBatch() rejects more than 500 messages before calling the API', async () => {
    let called = false;
    const client = new Hermaily({
      apiKey: KEY,
      fetch: async () => {
        called = true;
        return new Response('{}');
      },
    });
    const many = Array.from({ length: 501 }, () => ({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }));
    await assert.rejects(client.sendBatch(many), RangeError);
    assert.equal(called, false);
  });

  test('getMessage() GETs /v1/messages/{id} without a body, escaping the id', async () => {
    const message = {
      id: ACCEPTED.id,
      stream: 'transactional',
      from: 'Acme <hello@acme.example>',
      to: ['lucia@example.com'],
      subject: 'Your order is on its way',
      status: 'delivered',
      tags: ['shipping'],
      tag: 'shipping',
      created_at: '2026-11-21T10:42:01.000Z',
      sent_at: '2026-11-21T10:42:02.000Z',
      open_count: 0,
      click_count: 0,
      queue_reason: null,
      events: [{ type: 'delivery', recipient: 'lucia@example.com', occurred_at: '2026-11-21T10:42:03.120Z', data: {} }],
    };
    const api = await fakeApi([{ status: 200, body: message }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      assert.deepEqual(await client.getMessage(ACCEPTED.id), message);
      await client.getMessage('a/b?c').catch(() => {});

      assert.equal(api.requests[0].method, 'GET');
      assert.equal(api.requests[0].url, `/v1/messages/${ACCEPTED.id}`);
      assert.equal(api.requests[0].body, '');
      assert.equal(api.requests[0].headers['content-type'], undefined);
      assert.equal(api.requests[1].url, '/v1/messages/a%2Fb%3Fc');
    } finally {
      await api.close();
    }
  });

  test('getDomain() GETs /v1/domain', async () => {
    const domain = { domain: 'acme.example', verified: true, stream: null, account_status: 'active', can_send: true };
    const api = await fakeApi([{ status: 200, body: domain }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      assert.deepEqual(await client.getDomain(), domain);
      assert.equal(api.requests[0].method, 'GET');
      assert.equal(api.requests[0].url, '/v1/domain');
      assert.equal(api.requests[0].headers.authorization, `Bearer ${KEY}`);
    } finally {
      await api.close();
    }
  });

  test('upsertContact() posts a ContactRequest to /v1/contacts and returns the 201 body', async () => {
    const api = await fakeApi([{ status: 201, body: { id: '5d9a3c1e-0000-4000-8000-000000000001' } }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const contact = {
        email: 'lucia@example.com',
        first_name: 'Lucía',
        attributes: { plan: 'pro' },
        list_ids: ['5d9a3c1e-0000-4000-8000-000000000002'],
        consent_text: 'I want the monthly newsletter',
        consent_ip: '203.0.113.7',
        consent_at: '2026-11-21T10:00:00Z',
        consent_source: 'signup-form',
      };
      assert.deepEqual(await client.upsertContact(contact), { id: '5d9a3c1e-0000-4000-8000-000000000001' });
      assert.equal(api.requests[0].method, 'POST');
      assert.equal(api.requests[0].url, '/v1/contacts');
      assert.deepEqual(api.requests[0].json, contact);
    } finally {
      await api.close();
    }
  });
});

describe('Hermaily client: errors', () => {
  const cases = [
    [401, 'unauthorized', 'Invalid API key'],
    [402, 'quota_exceeded', 'Monthly quota used up'],
    [403, 'forbidden', 'This API key can only send through the transactional stream'],
    [404, 'not_found', 'Not found'],
    [409, 'conflict', 'The contact unsubscribed'],
    [422, 'validation', "The sender's domain (acme.example) is not verified in this account"],
    [429, 'rate_limited', 'Limit of 600 emails per minute exceeded'],
    [500, 'internal', 'Unexpected error'],
  ];
  for (const [status, code, message] of cases) {
    test(`HTTP ${status} becomes HermailyError with code ${code}`, async () => {
      const api = await fakeApi([
        { status, body: { error: { code, message } }, headers: { 'x-request-id': 'req-123' } },
      ]);
      try {
        const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
        const err = await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }).then(
          () => assert.fail('should have thrown'),
          (e) => e,
        );
        assert.ok(err instanceof HermailyError);
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'HermailyError');
        assert.equal(err.status, status);
        assert.equal(err.code, code);
        assert.equal(err.message, message);
        assert.equal(err.requestId, 'req-123');
        assert.deepEqual(err.body, { error: { code, message } });
      } finally {
        await api.close();
      }
    });
  }

  const retryCases = [
    ['7', 7],
    [undefined, null],
    ['soon', null],
    ['Wed, 21 Oct 2026 07:28:00 GMT', null],
  ];
  for (const [header, expected] of retryCases) {
    test(`HTTP 429 with Retry-After ${JSON.stringify(header)} gives retryAfter ${expected}`, async () => {
      const headers = header === undefined ? {} : { 'retry-after': header };
      const api = await fakeApi([
        { status: 429, body: { error: { code: 'rate_limited', message: 'Limit' } }, headers },
      ]);
      try {
        const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
        const err = await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }).catch((e) => e);
        assert.ok(err instanceof HermailyError);
        assert.equal(err.code, 'rate_limited');
        assert.equal(err.retryAfter, expected);
      } finally {
        await api.close();
      }
    });
  }

  test('a plain-text rejection (body that cannot be parsed) keeps the text, with code null', async () => {
    const api = await fakeApi([{ status: 422, body: 'Failed to deserialize the JSON body: missing field `subject`' }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const err = await client.send({ from: 'a@acme.example', to: 'b@example.com' }).catch((e) => e);
      assert.ok(err instanceof HermailyError);
      assert.equal(err.status, 422);
      assert.equal(err.code, null);
      assert.equal(err.message, 'Failed to deserialize the JSON body: missing field `subject` (HTTP 422)');
      assert.equal(err.requestId, null);
      assert.equal(err.body, 'Failed to deserialize the JSON body: missing field `subject`');
    } finally {
      await api.close();
    }
  });

  test('an empty error body still gives a useful message', async () => {
    const api = await fakeApi([{ status: 502, body: '' }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const err = await client.getDomain().catch((e) => e);
      assert.ok(err instanceof HermailyError);
      assert.equal(err.status, 502);
      assert.equal(err.code, null);
      assert.equal(err.message, 'HTTP 502');
    } finally {
      await api.close();
    }
  });

  test('a 2xx answer that is not JSON is an error, not a silent success', async () => {
    const api = await fakeApi([{ status: 202, body: 'ok' }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const err = await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' }).catch((e) => e);
      assert.ok(err instanceof HermailyError);
      assert.equal(err.status, 202);
      assert.equal(err.code, null);
    } finally {
      await api.close();
    }
  });

  test('a connection failure is a HermailyConnectionError (a HermailyError with status 0)', async () => {
    const api = await fakeApi([{ status: 200, body: {} }]);
    const baseUrl = api.baseUrl;
    await api.close();
    const client = new Hermaily({ apiKey: KEY, baseUrl });
    const err = await client.getDomain().catch((e) => e);
    assert.ok(err instanceof HermailyConnectionError);
    assert.ok(err instanceof HermailyError);
    assert.equal(err.status, 0);
    assert.equal(err.code, null);
    assert.equal(err.timedOut, false);
    assert.ok(err.cause);
  });

  test('timeoutMs aborts a slow request with a HermailyConnectionError', async () => {
    const api = await fakeApi([{ status: 200, body: {}, delayMs: 2000 }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl, timeoutMs: 50 });
      const started = Date.now();
      const err = await client.getDomain().catch((e) => e);
      assert.ok(err instanceof HermailyConnectionError);
      assert.equal(err.timedOut, true);
      assert.match(err.message, /50 ms/);
      assert.ok(Date.now() - started < 1500);
    } finally {
      await api.close();
    }
  });

  test('a per-call timeoutMs overrides the client one', async () => {
    const api = await fakeApi([{ status: 200, body: {}, delayMs: 2000 }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl, timeoutMs: 60_000 });
      const err = await client.getDomain({ timeoutMs: 30 }).catch((e) => e);
      assert.ok(err instanceof HermailyConnectionError);
      assert.equal(err.timedOut, true);
    } finally {
      await api.close();
    }
  });

  test('an AbortSignal passed by the caller cancels the request and is rethrown as is', async () => {
    const api = await fakeApi([{ status: 200, body: {}, delayMs: 2000 }]);
    try {
      const client = new Hermaily({ apiKey: KEY, baseUrl: api.baseUrl });
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 20);
      const err = await client.getDomain({ signal: controller.signal }).catch((e) => e);
      assert.equal(err.name, 'AbortError');
      assert.ok(!(err instanceof HermailyError));
    } finally {
      await api.close();
    }
  });

  test('a signal that is already aborted never reaches the API', async () => {
    let called = false;
    const client = new Hermaily({
      apiKey: KEY,
      fetch: async () => {
        called = true;
        return new Response('{}');
      },
    });
    const err = await client.getDomain({ signal: AbortSignal.abort() }).catch((e) => e);
    assert.equal(err.name, 'AbortError');
    assert.equal(called, false);
  });
});

describe('Hermaily client: configuration', () => {
  test('an injected fetch is used instead of the global one', async () => {
    const calls = [];
    const client = new Hermaily({
      apiKey: KEY,
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify(ACCEPTED), { status: 202, headers: { 'content-type': 'application/json' } });
      },
    });
    const res = await client.send({ from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' });
    assert.deepEqual(res, ACCEPTED);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.hermaily.com/v1/send');
    assert.equal(calls[0].init.method, 'POST');
    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
    assert.equal(headers.get('content-type'), 'application/json');
    assert.deepEqual(JSON.parse(calls[0].init.body), { from: 'a@acme.example', to: 'b@example.com', subject: 's', text: 't' });
    assert.ok(calls[0].init.signal);
  });

  test('the API key is required', () => {
    assert.throws(() => new Hermaily({ apiKey: '' }), TypeError);
    assert.throws(() => new Hermaily({}), TypeError);
  });

  test('lang must be en or es', () => {
    assert.throws(() => new Hermaily({ apiKey: KEY, lang: 'fr' }), RangeError);
  });

  test('the API key does not leak when the client is logged', () => {
    const client = new Hermaily({ apiKey: KEY });
    assert.ok(!JSON.stringify(client).includes(KEY));
    assert.ok(!Object.keys(client).some((k) => String(client[k]).includes(KEY)));
  });

  test('VERSION matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(VERSION, pkg.version);
  });
});
