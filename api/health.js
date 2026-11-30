const { json } = require('../lib/http');
const { configured } = require('../lib/store');

module.exports = function health(_req, res) {
  json(res, 200, { ok: true, webhookStorageConfigured: configured(), graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v23.0' });
};
