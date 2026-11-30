/**
 * /api/baileys — proxy seguro entre o frontend Vercel e o servidor Baileys.
 *
 * O frontend NUNCA fala diretamente com o servidor Baileys:
 *   - O BAILEYS_SERVER_SECRET nunca é exposto ao navegador.
 *   - Toda autenticação é feita aqui com DASHBOARD_API_KEY.
 *
 * Rotas suportadas (via query string ?action=...):
 *
 *   GET  ?action=stations                   — funcionários/estações registrados
 *   GET  ?action=sessions                   — lista sessões ativas
 *   GET  ?action=session&stationId=X        — info de uma sessão
 *   POST ?action=register                   — { stationId, agent }
 *   POST ?action=start                      — { stationId, agent, phoneNumber? }
 *   POST ?action=logout                     — { stationId }
 *   POST ?action=send                       — { stationId, to, text }
 *   GET  ?action=chats&stationId=X          — lista de conversas da estação
 *   GET  ?action=messages&stationId=X&jid=Y — mensagens de uma conversa
 *   GET  ?action=profile&stationId=X&jid=Y  — perfil do contato (foto/nome/número)
 *   POST ?action=purge                      — { stationId, ids?|jid?|all? } libera espaço
 *   GET  ?action=events&stationId=X         — SSE proxy para eventos em tempo real
 *
 * O histórico de conversas e mensagens é persistido no servidor Baileys
 * (PostgreSQL/ memória) — este proxy apenas encaminha as consultas.
 */

const { dashboardAuthorized, json, preflight } = require('../lib/http');
const {
  saveBaileysStation, getBaileysStation, allBaileysStations
} = require('../lib/store');

// ── Helpers ──────────────────────────────────────────────────────────────────

function baileysUrl(path) {
  const base = (process.env.BAILEYS_SERVER_URL || '').replace(/\/$/, '');
  if (!base) throw new Error('BAILEYS_SERVER_URL não configurada no servidor.');
  return `${base}/api${path}`;
}

async function baileysRequest(path, { method = 'GET', body, timeoutMs = 20000 } = {}) {
  const secret = process.env.BAILEYS_SERVER_SECRET;
  if (!secret) throw new Error('BAILEYS_SERVER_SECRET não configurada no servidor.');
  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      // Um deployment representa um único cliente; o servidor também aceita
      // isolamento por cliente e usa "default" para instalações existentes.
      'X-Client-Id': process.env.BAILEYS_CLIENT_ID || 'default'
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  opts.signal = controller.signal;
  try {
    const res = await fetch(baileysUrl(path), opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Baileys server respondeu ${res.status}`);
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`O servidor Baileys não respondeu em ${Math.round(timeoutMs / 1000)} segundos.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function baileysConfigured() {
  return Boolean(process.env.BAILEYS_SERVER_URL && process.env.BAILEYS_SERVER_SECRET);
}

function phoneFromJid(jid) {
  const [user, server] = String(jid || '').split('@');
  if (!['s.whatsapp.net', 'c.us'].includes(server)) return null;
  return (user || '').split(':')[0].replace(/\D/g, '') || null;
}

// ── Handler ───────────────────────────────────────────────────────────────────

module.exports = async function baileys(req, res) {
  // Responde ao preflight CORS (OPTIONS) antes de qualquer verificação de auth.
  if (preflight(req, res)) return;
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });

  const action = req.query?.action || req.body?.action;

  // ── GET: stations (funcionários) ──
  if (req.method === 'GET' && action === 'stations') {
    if (!baileysConfigured()) {
      const stored = await allBaileysStations();
      return json(res, 200, { stations: stored, configured: false });
    }
    try {
      const data = await baileysRequest('/stations');
      return json(res, 200, { stations: data.stations || [], configured: true });
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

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
    const limit = Math.max(1, Math.min(5000, Number(req.query?.limit) || 100));
    if (!baileysConfigured()) return json(res, 200, { chats: [] });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/chats?limit=${limit}`);
      return json(res, 200, { chats: data.chats || [] });
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  if (req.method === 'GET' && action === 'contacts') {
    const stationId = String(req.query?.stationId || '');
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    const limit = Math.max(1, Math.min(5000, Number(req.query?.limit) || 2000));
    if (!baileysConfigured()) return json(res, 200, { contacts: [] });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/contacts?limit=${limit}`);
      return json(res, 200, { contacts: data.contacts || [] });
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── GET: messages for a chat ──
  if (req.method === 'GET' && action === 'messages') {
    const stationId = String(req.query?.stationId || '');
    const jid = String(req.query?.jid || '');
    const limit = Math.max(1, Math.min(200, Number(req.query?.limit) || 50));
    if (!stationId || !jid) return json(res, 400, { error: 'stationId e jid são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 200, { messages: [] });
    try {
      const query = new URLSearchParams({ jid, limit: String(limit) });
      if (req.query?.before) query.set('before', String(req.query.before));
      if (req.query?.beforeId) query.set('beforeId', String(req.query.beforeId));
      const data = await baileysRequest(
        `/sessions/${encodeURIComponent(stationId)}/messages?${query.toString()}`
      );
      return json(res, 200, { messages: data.messages || [] });
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── GET: perfil do contato (foto, nome, número) ──
  if (req.method === 'GET' && action === 'profile') {
    const stationId = String(req.query?.stationId || '');
    const jid = String(req.query?.jid || '');
    if (!stationId || !jid) return json(res, 400, { error: 'stationId e jid são obrigatórios.' });
    if (!baileysConfigured()) {
      return json(res, 200, { profile: { jid, number: phoneFromJid(jid), name: null, picture: null } });
    }
    try {
      const refresh = req.query?.refresh === '1' ? '&refresh=1' : '';
      const data = await baileysRequest(
        `/sessions/${encodeURIComponent(stationId)}/profile?jid=${encodeURIComponent(jid)}${refresh}`
      );
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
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

    // Mantém cada conexão curta para não prender uma função serverless. O
    // cliente retoma o stream automaticamente; o limite maior da rota fica
    // reservado para ações que aguardam uma resposta real do WhatsApp.
    const secret = process.env.BAILEYS_SERVER_SECRET;
    const upstream = baileysUrl(`/sessions/${encodeURIComponent(stationId)}/events`);
    const controller = new AbortController();
    const keepAlive = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 8000);
    // A função devolve o stream antes do limite da Vercel. O cliente reconecta
    // automaticamente, enquanto os envios e consultas podem usar mais tempo.
    const streamLifetime = setTimeout(() => controller.abort(), 12000);
    let closed = false;
    res.on('close', () => {
      closed = true;
      clearInterval(keepAlive);
      clearTimeout(streamLifetime);
      controller.abort();
    });

    try {
      const upRes = await fetch(upstream, {
        headers: {
          Authorization: `Bearer ${secret}`,
          'X-Client-Id': process.env.BAILEYS_CLIENT_ID || 'default'
        },
        signal: controller.signal
      });
      if (!upRes.ok || !upRes.body) throw new Error(`Baileys server respondeu ${upRes.status}`);
      const reader = upRes.body.getReader();
      const decoder = new TextDecoder();
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        // O histórico é persistido no próprio servidor Baileys; aqui apenas
        // repassamos os eventos em tempo real para o navegador.
        res.write(decoder.decode(value, { stream: true }));
      }
    } catch (err) {
      if (!closed && err.name !== 'AbortError') res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
    } finally {
      clearInterval(keepAlive);
      clearTimeout(streamLifetime);
      if (!res.writableEnded) res.end();
    }
    return;
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido' });

  // ── POST: register employee/station (sem conectar) ──
  if (action === 'register') {
    const { stationId, agent } = req.body || {};
    if (!stationId || !agent) return json(res, 400, { error: 'stationId e agent são obrigatórios.' });
    if (!baileysConfigured()) {
      await saveBaileysStation({ stationId, agent, status: 'disconnected' });
      return json(res, 201, { ok: true, stationId, agent, configured: false });
    }
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/register`, {
        method: 'POST', body: { agent }
      });
      await saveBaileysStation({ stationId, agent, status: 'disconnected' });
      return json(res, 201, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── POST: start session ──
  if (action === 'start') {
    const { stationId, agent, phoneNumber } = req.body || {};
    if (!stationId || !agent) return json(res, 400, { error: 'stationId e agent são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado. Configure BAILEYS_SERVER_URL e BAILEYS_SERVER_SECRET no Vercel.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/start`, {
        method: 'POST', body: { agent, phoneNumber }, timeoutMs: 45000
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
  if (action === 'history') {
    const { stationId, jid, oldest, count } = req.body || {};
    if (!stationId || !jid || !oldest) return json(res, 400, { error: 'stationId, jid e oldest são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/history`, {
        method: 'POST', body: { jid, oldest: { ...oldest, count: Math.min(50, Number(count) || 50) } }, timeoutMs: 30000
      });
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  if (action === 'chat-action') {
    const { stationId, jid, chatAction, value } = req.body || {};
    if (!stationId || !jid || !chatAction) return json(res, 400, { error: 'stationId, jid e chatAction são obrigatórios.' });
    if (!baileysConfigured()) return json(res, 503, { error: 'Servidor Baileys não configurado.' });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/chat-action`, {
        method: 'POST', body: { jid, action: chatAction, value }, timeoutMs: 30000
      });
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
      // O servidor Baileys já persiste a mensagem enviada no histórico.
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/send`, {
        method: 'POST', body: { to, text }, timeoutMs: 45000
      });
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  // ── POST: purge — libera espaço no servidor/banco online ──
  if (action === 'purge') {
    const { stationId, ids, jid, all } = req.body || {};
    if (!stationId) return json(res, 400, { error: 'stationId é obrigatório.' });
    if (!baileysConfigured()) return json(res, 200, { ok: true, removed: 0 });
    try {
      const data = await baileysRequest(`/sessions/${encodeURIComponent(stationId)}/purge`, {
        method: 'POST', body: { ids, jid, all }
      });
      return json(res, 200, data);
    } catch (err) {
      return json(res, 502, { error: err.message });
    }
  }

  return json(res, 400, { error: 'Ação inválida.' });
};
