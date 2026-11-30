const { dashboardAuthorized, json, preflight } = require('../lib/http');
const { appBaseUrl, createState, finalize, publicConfig, validId } = require('../lib/onboarding');
const { stationById } = require('../lib/store');

module.exports = async function onboarding(req, res) {
  if (preflight(req, res)) return;
  if (req.method === 'GET') {
    if (req.query?.action === 'config') return json(res, 200, publicConfig());
    return json(res, 200, { service: 'meta-embedded-signup', redirectUri: `${appBaseUrl(req)}/onboarding.html` });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });
  const body = req.body || {};
  if (body.action === 'start') {
    if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
    if (!validId(body.stationId) || typeof body.agent !== 'string' || !body.agent.trim() || body.agent.length > 80) return json(res, 400, { error: 'stationId e agent são obrigatórios.' });
    const state = await createState(body.agent.trim(), body.stationId);
    return json(res, 201, { state, launchUrl: `${appBaseUrl(req)}/onboarding.html?state=${encodeURIComponent(state)}&station=${encodeURIComponent(body.stationId)}` });
  }
  if (body.action === 'complete') {
    try {
      if (typeof body.code !== 'string' || body.code.length < 10) return json(res, 400, { error: 'Código de autorização ausente.' });
      const station = await finalize(body);
      return json(res, 201, { station: { id: station.id, agent: station.agent, wabaId: station.wabaId, phoneNumberId: station.phoneNumberId, connectedAt: station.connectedAt } });
    } catch (error) { console.error('onboarding_error', error.message); return json(res, 400, { error: error.message }); }
  }
  if (body.action === 'station') {
    if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
    const station = await stationById(String(body.stationId || ''));
    return station ? json(res, 200, { station }) : json(res, 404, { error: 'Estação não conectada.' });
  }
  return json(res, 400, { error: 'Ação de onboarding inválida.' });
};
