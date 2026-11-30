const { saveEvent } = require('./store');

function inboundEvents(payload) {
  const events = [];
  for (const entry of payload.entry || []) for (const change of entry.changes || []) {
    if (change.field !== 'messages') continue;
    const value = change.value || {};
    for (const message of value.messages || []) {
      if (message.type !== 'text' || !message.text?.body || !message.id) continue;
      events.push({
        direction: 'inbound', id: message.id, phoneNumberId: value.metadata?.phone_number_id,
        contact: message.from, text: message.text.body, receivedAt: new Date(Number(message.timestamp) * 1000 || Date.now()).toISOString()
      });
    }
  }
  return events;
}

async function sendText({ phoneNumberId, to, text }) {
  const version = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text } })
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `Meta respondeu ${response.status}`);
  const event = { direction: 'outbound', id: body.messages?.[0]?.id, phoneNumberId, contact: to, text, sentAt: new Date().toISOString() };
  await saveEvent(event);
  return event;
}

module.exports = { inboundEvents, sendText };
