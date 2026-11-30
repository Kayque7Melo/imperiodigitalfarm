const crypto = require('crypto');
const { dashboardAuthorized, json, preflight } = require('../lib/http');
const { saveOperation } = require('../lib/store');

module.exports = async function operations(req, res) {
  if (preflight(req, res)) return;
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });
  const { agent, type, reference } = req.body || {};
  if (!/^[A-ZÀ-Ú][A-ZÀ-Ú .'-]{1,62}$/i.test(String(agent)) || type !== 'business_portfolio_created' || (reference !== undefined && !/^[A-Za-z0-9._-]{1,100}$/.test(String(reference)))) return json(res, 400, { error: 'agent, type e reference inválidos.' });
  const event = { id: crypto.randomUUID(), agent: String(agent).trim(), type, reference: reference ? String(reference) : null, recordedAt: new Date().toISOString() };
  await saveOperation(event);
  return json(res, 201, { event });
};
