const crypto = require('crypto');

// O app desktop (WebView2) carrega a interface a partir de um arquivo local e
// chama estas APIs em outra origem. Sem os cabeçalhos CORS abaixo o navegador
// bloqueia a resposta (inclusive o QR Code de conexão do WhatsApp).
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function preflight(req, res) {
  if ((req.method || '').toUpperCase() === 'OPTIONS') {
    cors(res);
    res.status(204).end();
    return true;
  }
  return false;
}

function json(res, status, body) {
  cors(res);
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(body));
}

function verifiedSignature(body, header, appSecret) {
  if (!header || !appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(body).digest('hex')}`;
  const actual = Buffer.from(header);
  const comparison = Buffer.from(expected);
  return actual.length === comparison.length && crypto.timingSafeEqual(actual, comparison);
}

function dashboardAuthorized(req) {
  // Compatibilidade com o nome já usado no ambiente de produção da Vercel.
  const expected = process.env.DASHBOARD_API_KEY || process.env.CHAVE_API_DO_PAINEL;
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = { dashboardAuthorized, json, verifiedSignature, preflight, cors };
