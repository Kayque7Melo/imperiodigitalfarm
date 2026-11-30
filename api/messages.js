const { dashboardAuthorized, json, preflight } = require('../lib/http');
const { recentEvents, stationById } = require('../lib/store');
const { sendText } = require('../lib/whatsapp');

module.exports = async function messages(req, res) {
  if (preflight(req, res)) return;
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
  if (req.method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(req.query?.limit) || 50));
    return json(res, 200, { events: await recentEvents(limit) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });
  const { stationId, phoneNumberId: suppliedPhoneNumberId, to, text } = req.body || {};
  const station = stationId ? await stationById(String(stationId)) : null;
  const phoneNumberId = station?.phoneNumberId || suppliedPhoneNumberId;
  if (stationId && !station) return json(res, 404, { error: 'Estação não vinculada a um número oficial.' });
  if (!/^[0-9]{5,30}$/.test(String(phoneNumberId)) || !/^[0-9]{5,30}$/.test(String(to)) || typeof text !== 'string' || !text.trim() || text.length > 4096) {
    return json(res, 400, { error: 'phoneNumberId, to e text são obrigatórios.' });
  }
  if (!process.env.WHATSAPP_ACCESS_TOKEN) return json(res, 503, { error: 'Token da WhatsApp Cloud API não configurado.' });
  try { return json(res, 200, { event: await sendText({ phoneNumberId, to, text: text.trim() }) }); }
  catch (error) { console.error('send_error', error.message); return json(res, 502, { error: 'A Meta recusou o envio.', detail: error.message }); }
};
