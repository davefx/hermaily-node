// Test helpers: a local HTTP server that records each request and answers with whatever the test queues.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

export const FIXTURES = new URL('./fixtures/', import.meta.url);

/** The raw bytes of a fixture, exactly as stored (the same file as hermaily-php tests/Fixtures). */
export function fixture(name) {
  return readFileSync(new URL(name, FIXTURES), 'utf8');
}

/**
 * Starts a fake API. `responses` is a list of { status, body, headers, delayMs } answered in order (the last
 * one repeats). Every request is recorded in `requests` as { method, url, headers, body, json }.
 */
export async function fakeApi(responses) {
  const queue = [...responses];
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let json;
      try {
        json = body ? JSON.parse(body) : undefined;
      } catch {
        json = undefined;
      }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body, json });
      const r = queue.length > 1 ? queue.shift() : queue[0];
      const send = () => {
        const payload = typeof r.body === 'string' ? r.body : r.body === undefined ? '' : JSON.stringify(r.body);
        const headers = {
          'content-type': typeof r.body === 'string' ? 'text/plain; charset=utf-8' : 'application/json',
          ...(r.headers ?? {}),
        };
        res.writeHead(r.status, headers);
        res.end(payload);
      };
      if (r.delayMs) {
        setTimeout(send, r.delayMs);
      } else {
        send();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

export const ACCEPTED = {
  id: '0b5e0bd8-61c8-4c4c-9f8f-2d1f1d8e9d11',
  to: ['lucia@example.com'],
  submitted_at: '2026-11-21T10:42:01.000Z',
  status: 'queued',
};
