/**
 * /api/baileys — proxy seguro entre o frontend Vercel e o servidor Baileys.
 *
 * O frontend NUNCA fala diretamente com o servidor Baileys:
 *   - O BAILEYS_SERVER_SECRET nunca é exposto ao navegador.
 *   - Toda autenticação é feita aqui com DASHBOARD_API_KEY.
 *
 * Rotas suportadas (via query string ?action=...):
 *
 *   GET  ?action=sessions                   — lista sessões
 *   GET  ?action=session&stationId=X        — info de uma sessão
 *   POST ?action=start                      — { stationId, agent, phoneNumber? }
 *   POST ?action=logout                     — { stationId }
 *   POST ?action=send                       — { stationId, to, text }
 *   GET  ?action=chats&stationId=X          — lista de conversas da estação
 *   GET  ?action=messages&stationId=X&jid=Y — mensagens de uma conversa
 *   GET  ?action=events&stationId=X         — SSE proxy para eventos em tempo real
 */

const { dashboardAuthorized, json } = require('../lib/http');
const {
  saveBaileysMessage, getChatList, getChatMessages,
  saveBaileysStation, getBaileysStation, allBaileysStations
} = require('../lib/store');

// ── Helpers ──────────────────────────────────────────────────────────────────

function baileysUrl(path) {
  const base = (process.env.BAILEYS_SERVER_URL || '').replace(/\/$/, '');
  if (!base) throw new Error('BAILEYS_SERVER_URL não configurada no servidor.');
  return `${base}/api${path}`;
}

async function baileysRequest(path, { method = 'GET', body } = {}) {
  const secret = process.env.BAILEYS_SERVER_SECRET;
  if (!secret) throw new Error('BAILEYS_SERVER_SECRET não configurada no servidor.');
  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json'
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(baileysUrl(path), opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Baileys server respondeu ${res.status}`);
  return data;
}

function baileysConfigured() {
  return Boolean(process.env.BAILEYS_SERVER_URL && process.env.BAILEYS_SERVER_SECRET);
}

// ── Handler ───────────────────────────────────────────────────────────────────

module.exports = async function baileys(req, res) {
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });

  const action = req.query?.action || req.body?.action;

  // ── GET: sessions list ──
  if (req.method === 'GET' && action === 'sessions') {
    if (!baileysConfigured()) {
      // Fallback: return stations stored in Redis
      const stored = await allBaileysStations();
      return json(res, 200, { sessions: stored, configured: false });
    }
    try {
      const data = await baileysRequest('/sessions');
      return json(res, 200, { sessions: data.sessions, configured: true });
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── GET: single session ──
  if (req.method === 'GET' && action === 'session') {
    const stationId = String(req.query?.stationId || '');
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    if (!baileysConfigured()) {
      const stored = await getBaileysStation(stationId);
      return stored ? json(res, 200, { session: stored }) : json(res, 404, { error: 'Sessão não encontrada.' });
    }
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}`);
      if (data.session) await saveBaileysStation(data.session);
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── GET: chat list ──
  if (req.method === 'GET' && action === 'chats') {
    const stationId = String(req.query?.stationId || '');
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    const chats = await getChatList(stationId);
    return json(res, 200, { chats });
  }

  // ── GET: messages for a chat ──
  if (req.method === 'GET' && action === 'messages') {
    const stationId = String(req.query?.stationId || '');
    const jid = String(req.query?.jid || '');
    const limit = Math.max(1, Math.min(200, Number(req.query?.limit) || 50));
    if (!stationId || !jid) return json(res, 400, { error: 'stationId e jid são obrigatórios.' });
    const messages = await getChatMessages(stationId, jid, limit);
    return json(res, 200, { messages });
  }

  // ── GET: SSE events proxy ──
  if (req.method === 'GET' && action === 'events') {
    const stationId = String(req.query?.stationId || '');
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado.' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Vercel serverless has a maximum execution time (15 s here).
    // For SSE we forward events by polling the Baileys server via long-polling
    // since we can't hold open a streaming fetch connection reliably in serverless.
    // Instead, the client connects directly to this endpoint which proxies the
    // upstream SSE from the Baileys server for the duration of the function.
    const secret = process.env.BAILEYS_SERVER_SECRET;
    const upstream = baileysUrl(`/sessions/${encodeURIComponent(stationId)}/events`);
    const keepAlive = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 8000);
    let closed = false;
    req.on('close', () => { closed = true; clearInterval(keepAlive); });

    try {
      const upRes = await fetch(upstream, {
        headers: { Authorization: `Bearer ${secret}` },
        signal: req.signal
      });
      const reader = upRes.body.getReader();
      const decoder = new TextDecoder();
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        res.write(chunk);
        // Persist message events to Redis for the chat history
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            const payload = JSON.parse(line.slice(5).trim());
            if (payload.id && payload.remoteJid) {
              await saveBaileysMessage({ ...payload, stationId });
            }
            if (payload.status && payload.stationId) {
              await saveBaileysStation(payload);
            }
          } catch (_) {}
        }
      }
    } catch (err) {
      if (!closed) res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
    } finally {
      clearInterval(keepAlive);
      res.end();
    }
    return;
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });

  // ── POST: start session ──
  if (action === 'start') {
    const { stationId, agent, phoneNumber } = req.body || {};
    if (!stationId || !agent) return json(res, 400, { error: 'stationId e agent são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado. Configure BAILEYS_SERVER_URL e BAILEYS_SERVER_SECRET no Vercel.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/start`, {
        method: 'POST', body: { agent, phoneNumber }
      });
      if (data.session) await saveBaileysStation({ ...data.session, stationId });
      return json(res, 201, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── POST: logout ──
  if (action === 'logout') {
    const { stationId } = req.body || {};
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/logout`, { method: 'POST' });
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── POST: send message ──
  if (action === 'send') {
    const { stationId, to, text } = req.body || {};
    if (!stationId || !to || !text) return json(res, 400, { error: 'stationId, to e text são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/send`, {
        method: 'POST', body: { to, text }
      });
      if (data.event) await saveBaileysMessage({ ...data.event, stationId });
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  return json(res, 400, { error: 'Ação inválida.' });
};
