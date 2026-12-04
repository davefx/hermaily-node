import nodemailer, { type SendMailOptions } from 'nodemailer';
import {
  Hermaily,
  HermailyError,
  isBatchError,
  verifyWebhook,
  type Accepted,
  type ErrorCode,
  type KeyDomain,
  type Message,
  type SendRequest,
  type WebhookEvent,
} from 'hermaily';
import { hermailyTransport, type HermailyMailOptions, type HermailySentInfo } from 'hermaily/nodemailer';

const client = new Hermaily({ apiKey: 'hm_x', lang: 'es', timeoutMs: 10_000 });
const request: SendRequest = { from: 'Acme <hello@acme.example>', to: 'lucia@example.com', subject: 'Hi', text: 'Hello', tags: ['a'] };
const accepted: Promise<Accepted> = client.send(request);
const message: Promise<Message> = client.getMessage('id');
const domain: Promise<KeyDomain> = client.getDomain({ signal: AbortSignal.timeout(1000) });
void accepted;
void message;
void domain;

async function batch(): Promise<string[]> {
  const res = await client.sendBatch([request]);
  return res.data.map((entry) => (isBatchError(entry) ? entry.error.code : entry.id));
}
void batch;

try {
  await client.send(request);
} catch (e) {
  if (e instanceof HermailyError) {
    const code: ErrorCode | null = e.code;
    const status: number = e.status;
    const requestId: string | null = e.requestId;
    void [code, status, requestId];
  }
}

const event: WebhookEvent = verifyWebhook('{}', new Headers(), 'secret', { toleranceSec: 300 });
if (event.type === 'bounce') {
  const diagnostic = event.data.diagnostic;
  const orderId = event.message.metadata.order_id;
  void [diagnostic, orderId];
}

const transporter = nodemailer.createTransport(hermailyTransport({ apiKey: 'hm_x' }));
const mail: SendMailOptions & HermailyMailOptions = {
  from: 'hello@acme.example',
  to: 'lucia@example.com',
  subject: 'Hi',
  text: 'Hello',
  hermaily: { tags: ['welcome'], metadata: { user_id: 7 }, stream: 'transactional' },
};
const info = (await transporter.sendMail(mail)) as unknown as HermailySentInfo;
const status: Accepted['status'] = info.hermaily.status;
void status;
