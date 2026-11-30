const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

const webhook = require('../api/webhook');
const messages = require('../api/messages');
const { inboundEvents } = require('../lib/whatsapp');
const { verifiedSignature } = require('../lib/http');
const { createState, consumeState, publicConfig } = require('../lib/onboarding');
const { saveStation, stationForPhone } = require('../lib/store');

function response() {
  return {
    headers: {}, statusCode: null, body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    send(value) { this.body = value; return this; }
  };
}

test('extracts only inbound text messages with an id', () => {
  const events = inboundEvents({ entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: '12345' }, messages: [
      { id: 'wamid.1', from: '5511999999999', timestamp: '1730000000', type: 'text', text: { body: 'Olá' } },
      { id: 'wamid.2', from: '5511999999999', type: 'image' }
    ]
  }}]}]});
  assert.deepEqual(events.map(event => [event.id, event.phoneNumberId, event.text]), [['wamid.1', '12345', 'Olá']]);
});

test('checks the signature against the original webhook bytes', () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  const secret = 'meta-app-secret';
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  assert.equal(verifiedSignature(raw, signature, secret), true);
  assert.equal(verifiedSignature(Buffer.from('{ }'), signature, secret), false);
});

test('validates the Meta challenge without exposing secrets', async () => {
  process.env.WHATSAPP_VERIFY_TOKEN = 'test-token';
  const res = response();
  await webhook({ method: 'GET', query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'test-token', 'hub.challenge': 'challenge' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'challenge');
});

test('rejects dashboard message reads without a dashboard key', async () => {
  process.env.DASHBOARD_API_KEY = 'dashboard-secret';
  const res = response();
  await messages({ method: 'GET', headers: {}, query: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.match(res.body, /Não autorizado/);
});

test('creates a single-use state for official embedded signup', async () => {
  const state = await createState('Ana', 'mesa-ana');
  assert.match(state, /^[A-Za-z0-9_-]{30,}$/);
  const pending = await consumeState(state);
  assert.equal(pending.agent, 'Ana');
  assert.equal(pending.stationId, 'mesa-ana');
  assert.equal(typeof pending.createdAt, 'string');
  assert.equal(await consumeState(state), null);
});

test('maps an official number to its station without storing an access token', async () => {
  await saveStation({ id: 'mesa-ana', agent: 'Ana', wabaId: '12345', phoneNumberId: '67890' });
  const station = await stationForPhone('67890');
  assert.equal(station.agent, 'Ana');
  assert.equal(Object.hasOwn(station, 'accessToken'), false);
});

test('exposes only non-secret Meta embedded-signup configuration', () => {
  process.env.META_APP_ID = '123'; process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = '456';
  assert.deepEqual(publicConfig(), { appId: '123', configId: '456', graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v23.0' });
});
