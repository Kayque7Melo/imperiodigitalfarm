const crypto = require('crypto');

function json(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(body));
}

function rawBody(req) {
  if (typeof req.body === 'string') return Buffer.from(req.body);
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));
  return Buffer.alloc(0);
}

function verifiedSignature(req, appSecret) {
  const header = req.headers['x-hub-signature-256'];
  if (!header || !appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody(req)).digest('hex')}`;
  const actual = Buffer.from(header);
  const comparison = Buffer.from(expected);
  return actual.length === comparison.length && crypto.timingSafeEqual(actual, comparison);
}

function dashboardAuthorized(req) {
  const expected = process.env.DASHBOARD_API_KEY;
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = { dashboardAuthorized, json, verifiedSignature };
