// GET /api/health: used by Docker, uptime monitors and the load balancer.
import type { APIHandler } from 'filesystem-routing/api';
import { getDb } from '../../server/db.ts';
import { checkHealth } from '../../server/health.ts';

export const GET: APIHandler = async () => {
  const report = await checkHealth(() => getDb().ping());
  return Response.json(report, {
    status: report.status === 'healthy' ? 200 : 503,
    headers: { 'cache-control': 'no-store' },
  });
};
