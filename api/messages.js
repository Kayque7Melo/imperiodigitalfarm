const { dashboardAuthorized, json } = require('../lib/http');
const { recentEvents } = require('../lib/store');
const { sendText } = require('../lib/whatsapp');

module.exports = async function messages(req, res) {
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
  if (req.method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(req.query?.limit) || 50));
    return json(res, 200, { events: await recentEvents(limit) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });
  const { phoneNumberId, to, text } = req.body || {};
  if (!/^[0-9]{5,30}$/.test(String(phoneNumberId)) || !/^[0-9]{5,30}$/.test(String(to)) || typeof text !== 'string' || !text.trim() || text.length > 4096) {
    return json(res, 400, { error: 'phoneNumberId, to e text são obrigatórios.' });
  }
  if (!process.env.WHATSAPP_ACCESS_TOKEN) return json(res, 503, { error: 'Token da WhatsApp Cloud API não configurado.' });
  try { return json(res, 200, { event: await sendText({ phoneNumberId, to, text: text.trim() }) }); }
  catch (error) { console.error('send_error', error.message); return json(res, 502, { error: 'A Meta recusou o envio.', detail: error.message }); }
};
