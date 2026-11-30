const memory = new Map();

function configured() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redis(command) {
  const response = await fetch(process.env.UPSTASH_REDIS_REST_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  if (!response.ok) throw new Error(`Redis respondeu ${response.status}`);
  return response.json();
}

async function once(messageId) {
  if (configured()) {
    const result = await redis(['SET', `wamid:${messageId}`, '1', 'NX', 'EX', 604800]);
    return result.result === 'OK';
  }
  if (memory.has(messageId)) return false;
  memory.set(messageId, Date.now());
  return true;
}

async function saveEvent(event) {
  if (configured()) {
    await redis(['LPUSH', 'whatsapp:events', JSON.stringify(event)]);
    await redis(['LTRIM', 'whatsapp:events', 0, 999]);
    return;
  }
  const events = memory.get('events') || [];
  events.unshift(event);
  memory.set('events', events.slice(0, 1000));
}

async function recentEvents(limit) {
  if (configured()) {
    const result = await redis(['LRANGE', 'whatsapp:events', 0, limit - 1]);
    return (result.result || []).map(JSON.parse);
  }
  return (memory.get('events') || []).slice(0, limit);
}

async function saveOperation(operation) {
  if (configured()) {
    await redis(['LPUSH', 'operations:events', JSON.stringify(operation)]);
    await redis(['LTRIM', 'operations:events', 0, 999]);
    return;
  }
  const operations = memory.get('operations') || [];
  operations.unshift(operation);
  memory.set('operations', operations.slice(0, 1000));
}

async function recentOperations(limit) {
  if (configured()) {
    const result = await redis(['LRANGE', 'operations:events', 0, limit - 1]);
    return (result.result || []).map(JSON.parse);
  }
  return (memory.get('operations') || []).slice(0, limit);
}

module.exports = { configured, once, recentEvents, saveEvent, recentOperations, saveOperation };
