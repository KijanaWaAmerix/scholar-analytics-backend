export interface HealthReport {
  status: 'healthy' | 'degraded';
  database: 'connected' | 'unreachable';
  uptimeSeconds: number;
  time: string;
}

/** Pure on purpose, so it is easy to test: pass in anything that can ping the database. */
export async function checkHealth(
  ping: () => Promise<unknown>,
  now: () => Date = () => new Date(),
  uptime: () => number = () => process.uptime(),
): Promise<HealthReport> {
  let database: HealthReport['database'] = 'connected';
  try {
    await ping();
  } catch {
    database = 'unreachable';
  }
  return {
    status: database === 'connected' ? 'healthy' : 'degraded',
    database,
    uptimeSeconds: Math.round(uptime()),
    time: now().toISOString(),
  };
}
