const { json, preflight } = require('../lib/http');
const { configured } = require('../lib/store');

module.exports = function health(req, res) {
  if (preflight(req, res)) return;
  json(res, 200, { ok: true, webhookStorageConfigured: configured(), graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v23.0' });
};
