const crypto = require('crypto');

function json(res, status, body) {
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

module.exports = { dashboardAuthorized, json, verifiedSignature };
