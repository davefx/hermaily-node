import hermaily = require('hermaily');
import transport = require('hermaily/nodemailer');

const client = new hermaily.Hermaily({ apiKey: 'hm_x' });
const p: Promise<hermaily.Accepted> = client.send({ from: 'a@acme.example', to: ['b@example.com'], subject: 's', html: '<p>x</p>' });
void p;
const t: transport.HermailyTransport = transport.hermailyTransport({ client });
void t;
const header: string = hermaily.signWebhook(Buffer.from('{}'), 'secret');
void header;
