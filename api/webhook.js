const { json, verifiedSignature } = require('../lib/http');
const { inboundEvents } = require('../lib/whatsapp');
const { configured, once, saveEvent } = require('../lib/store');

module.exports = async function webhook(req, res) {
  if (req.method === 'GET') {
    const query = req.query || {};
    if (query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN) {
      return res.status(200).send(query['hub.challenge']);
    }
    return res.status(403).send('Token de validação inválido');
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });
  if (!configured()) return json(res, 503, { error: 'Configure Redis REST antes de receber eventos em produção.' });
  if (!verifiedSignature(req, process.env.WHATSAPP_APP_SECRET)) return json(res, 401, { error: 'Assinatura inválida' });
  try {
    for (const event of inboundEvents(req.body || {})) if (await once(event.id)) await saveEvent(event);
    return res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('webhook_error', error.message);
    return json(res, 500, { error: 'Falha ao gravar evento' });
  }
};
