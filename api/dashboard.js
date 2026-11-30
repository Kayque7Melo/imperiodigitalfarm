const { dashboardAuthorized, json, preflight } = require('../lib/http');
const { recentEvents, recentOperations, stations } = require('../lib/store');

module.exports = async function dashboard(req, res) {
  if (preflight(req, res)) return;
  if (!dashboardAuthorized(req)) return json(res, 401, { error: 'Não autorizado' });
  if (req.method !== 'GET') return json(res, 405, { error: 'Método não permitido' });
  const [messages, operations, connectedStations] = await Promise.all([recentEvents(1000), recentOperations(1000), stations()]);
  const ranking = {};
  for (const operation of operations) if (operation.type === 'business_portfolio_created') ranking[operation.agent] = (ranking[operation.agent] || 0) + 1;
  return json(res, 200, {
    updatedAt: new Date().toISOString(),
    messages: { total: messages.length, inbound: messages.filter(event => event.direction === 'inbound').length },
    operations: { total: operations.length, businessPortfolios: operations.filter(event => event.type === 'business_portfolio_created').length },
    stations: connectedStations.map(({ id, agent, phoneNumberId, wabaId, connectedAt, updatedAt }) => ({ id, agent, phoneNumberId, wabaId, connectedAt, updatedAt })),
    ranking: Object.entries(ranking).map(([agent, completed]) => ({ agent, completed })).sort((a, b) => b.completed - a.completed || a.agent.localeCompare(b.agent))
  });
};
