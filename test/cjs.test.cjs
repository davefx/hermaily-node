// The CommonJS build: require() of both entry points resolves through the exports map and exposes the same API.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('require("hermaily") loads the CommonJS build', () => {
  const hermaily = require('hermaily');
  assert.match(require.resolve('hermaily'), /dist[\\/]cjs[\\/]index\.js$/);
  assert.equal(typeof hermaily.Hermaily, 'function');
  assert.equal(typeof hermaily.HermailyError, 'function');
  assert.equal(typeof hermaily.HermailyConnectionError, 'function');
  assert.equal(typeof hermaily.verifyWebhook, 'function');
  assert.equal(typeof hermaily.verifyWebhookSignature, 'function');
  assert.equal(typeof hermaily.parseWebhookEvent, 'function');
  assert.equal(typeof hermaily.signWebhook, 'function');
  assert.equal(typeof hermaily.isBatchError, 'function');
  assert.equal(hermaily.VERSION, require('../package.json').version);
});

test('require("hermaily/nodemailer") loads the CommonJS transport', () => {
  const { hermailyTransport, HermailyTransport } = require('hermaily/nodemailer');
  assert.match(require.resolve('hermaily/nodemailer'), /dist[\\/]cjs[\\/]nodemailer\.js$/);
  const t = hermailyTransport({ apiKey: 'hm_x' });
  assert.ok(t instanceof HermailyTransport);
  assert.equal(t.name, 'Hermaily');
});

test('signatures computed by the CommonJS build match the ESM fixture vector', () => {
  const { signWebhook } = require('hermaily');
  const body = require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'delivery.json'), 'utf8');
  assert.equal(signWebhook(body, 'hmwh_test_secret', 1763721723), 't=1763721723,v1=14afe491d00c29bbc72cd82c46752623c6d7f62417883292558f5d930edea812');
});
