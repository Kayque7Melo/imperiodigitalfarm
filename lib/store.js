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

function stationKey(id) { return `whatsapp:station:${id}`; }

async function put(key, value, ttlSeconds) {
  const serialized = JSON.stringify(value);
  if (configured()) {
    const command = ttlSeconds ? ['SET', key, serialized, 'EX', ttlSeconds] : ['SET', key, serialized];
    await redis(command);
    return;
  }
  memory.set(key, { value, expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
}

async function get(key) {
  if (configured()) {
    const result = await redis(['GET', key]);
    return result.result ? JSON.parse(result.result) : null;
  }
  const record = memory.get(key);
  if (!record) return null;
  if (record.expiresAt && record.expiresAt < Date.now()) { memory.delete(key); return null; }
  return record.value ?? record;
}

async function take(key) {
  const value = await get(key);
  if (configured()) await redis(['DEL', key]);
  else memory.delete(key);
  return value;
}

async function saveStation(station) {
  const saved = { ...station, updatedAt: new Date().toISOString() };
  await put(stationKey(saved.id), saved);
  if (saved.phoneNumberId) await put(`whatsapp:phone:${saved.phoneNumberId}`, saved.id);
  if (configured()) await redis(['HSET', 'whatsapp:stations', saved.id, JSON.stringify(saved)]);
  else {
    const stations = memory.get('stations') || new Map();
    stations.set(saved.id, saved);
    memory.set('stations', stations);
  }
  return saved;
}

async function stationById(id) { return get(stationKey(id)); }

async function stationForPhone(phoneNumberId) {
  const id = await get(`whatsapp:phone:${phoneNumberId}`);
  return id ? stationById(id) : null;
}

async function stations() {
  if (configured()) {
    const result = await redis(['HVALS', 'whatsapp:stations']);
    return (result.result || []).map(JSON.parse);
  }
  return Array.from((memory.get('stations') || new Map()).values());
}

// ─── Baileys: per-chat message history ───────────────────────────────────────

function chatKey(stationId, jid) {
  return `baileys:chat:${stationId}:${jid}`;
}
function chatListKey(stationId) {
  return `baileys:chatlist:${stationId}`;
}

/**
 * Persist one message event (inbound or outbound) for a Baileys session.
 */
async function saveBaileysMessage(msg) {
  const { stationId, remoteJid } = msg;
  if (!stationId || !remoteJid) return;
  if (configured()) {
    const key = chatKey(stationId, remoteJid);
    await redis(['LPUSH', key, JSON.stringify(msg)]);
    await redis(['LTRIM', key, 0, 499]);
    // Update chat list: ZADD with timestamp score so it sorts by recency
    const score = msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now();
    await redis(['ZADD', chatListKey(stationId), score, remoteJid]);
    return;
  }
  const key = chatKey(stationId, remoteJid);
  const list = memory.get(key) || [];
  list.unshift(msg);
  memory.set(key, list.slice(0, 500));
  // In-memory chat list as a simple Map: jid → score
  const listKey = chatListKey(stationId);
  const chatList = memory.get(listKey) || new Map();
  chatList.set(remoteJid, msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now());
  memory.set(listKey, chatList);
}

/**
 * Returns sorted chat list (most recent first) for a station.
 * Each entry: { jid, lastMessageAt }
 */
async function getChatList(stationId) {
  if (configured()) {
    const result = await redis(['ZREVRANGE', chatListKey(stationId), 0, 199, 'WITHSCORES']);
    const items = result.result || [];
    const out = [];
    for (let i = 0; i < items.length; i += 2) {
      out.push({ jid: items[i], lastMessageAt: new Date(Number(items[i + 1])).toISOString() });
    }
    return out;
  }
  const chatList = memory.get(chatListKey(stationId)) || new Map();
  return Array.from(chatList.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([jid, ts]) => ({ jid, lastMessageAt: new Date(ts).toISOString() }));
}

/**
 * Returns message history for a specific chat, newest first.
 */
async function getChatMessages(stationId, jid, limit = 50) {
  const key = chatKey(stationId, jid);
  if (configured()) {
    const result = await redis(['LRANGE', key, 0, limit - 1]);
    return (result.result || []).map(JSON.parse);
  }
  return (memory.get(key) || []).slice(0, limit);
}

// ─── Baileys: station profile cache ──────────────────────────────────────────

async function saveBaileysStation(info) {
  // info: { stationId, agent, status, profile, connectedAt }
  await put(`baileys:station:${info.stationId}`, info);
  if (configured()) {
    await redis(['HSET', 'baileys:stations', info.stationId, JSON.stringify(info)]);
  } else {
    const map = memory.get('baileys:stations') || new Map();
    map.set(info.stationId, info);
    memory.set('baileys:stations', map);
  }
}

async function getBaileysStation(stationId) {
  return get(`baileys:station:${stationId}`);
}

async function allBaileysStations() {
  if (configured()) {
    const result = await redis(['HVALS', 'baileys:stations']);
    return (result.result || []).map(JSON.parse);
  }
  return Array.from((memory.get('baileys:stations') || new Map()).values());
}

module.exports = {
  configured, once, recentEvents, saveEvent, recentOperations, saveOperation,
  put, get, take, saveStation, stationById, stationForPhone, stations,
  // Baileys extensions
  saveBaileysMessage, getChatList, getChatMessages,
  saveBaileysStation, getBaileysStation, allBaileysStations
};
