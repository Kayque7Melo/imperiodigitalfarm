const crypto = require('crypto');
const { put, take, saveStation } = require('./store');

function appBaseUrl(req) {
  return process.env.APP_BASE_URL || `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`;
}

function publicConfig() {
  return {
    appId: process.env.META_APP_ID || '',
    configId: process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || '',
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v23.0'
  };
}

function validId(value) { return /^[A-Za-z0-9_-]{2,80}$/.test(String(value || '')); }

async function createState(agent, stationId) {
  const state = crypto.randomBytes(32).toString('base64url');
  await put(`onboarding:state:${state}`, { agent, stationId, createdAt: new Date().toISOString() }, 600);
  return state;
}

async function consumeState(state) {
  if (!validId(state) || state.length < 30) return null;
  return take(`onboarding:state:${state}`);
}

async function exchangeCode(code) {
  const { appId, graphVersion } = publicConfig();
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!appId || !secret) throw new Error('META_APP_ID e WHATSAPP_APP_SECRET são necessários para concluir o onboarding.');
  const params = new URLSearchParams({ client_id: appId, client_secret: secret, code });
  const response = await fetch(`https://graph.facebook.com/${graphVersion}/oauth/access_token?${params}`);
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error(body.error?.message || 'A Meta não aceitou o código de onboarding.');
  return body.access_token;
}

async function subscribeWebhook(wabaId, accessToken) {
  const version = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || 'Não foi possível inscrever o webhook na WABA.');
}

async function finalize({ state, code, wabaId, phoneNumberId }) {
  const pending = await consumeState(state);
  if (!pending) throw new Error('Sessão de conexão expirada ou já utilizada. Inicie novamente.');
  if (!/^[0-9]{5,30}$/.test(String(wabaId)) || !/^[0-9]{5,30}$/.test(String(phoneNumberId))) throw new Error('A Meta não informou uma WABA e um número válidos.');
  const token = await exchangeCode(code);
  await subscribeWebhook(wabaId, token);
  // O token temporário não é retornado nem persistido: operações posteriores usam o System User token do servidor.
  return saveStation({ id: pending.stationId, agent: pending.agent, wabaId: String(wabaId), phoneNumberId: String(phoneNumberId), connectedAt: new Date().toISOString(), source: 'meta_embedded_signup' });
}

module.exports = { appBaseUrl, createState, consumeState, finalize, publicConfig, validId };
