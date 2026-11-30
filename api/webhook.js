const { json, verifiedSignature } = require('../lib/http');
const { inboundEvents } = require('../lib/whatsapp');
const { configured, once, saveEvent, stationForPhone } = require('../lib/store');

async function readBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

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
  try {
    const raw = await readBody(req);
    if (!verifiedSignature(raw, req.headers['x-hub-signature-256'], process.env.WHATSAPP_APP_SECRET)) return json(res, 401, { error: 'Assinatura inválida' });
    const payload = JSON.parse(raw.toString('utf8'));
    for (const event of inboundEvents(payload)) {
      if (!await once(event.id)) continue;
      const station = await stationForPhone(event.phoneNumberId);
      if (station) event.stationId = station.id, event.agent = station.agent;
      await saveEvent(event);
    }
    return res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('webhook_error', error.message);
    return json(res, 500, { error: 'Falha ao gravar evento' });
  }
};
