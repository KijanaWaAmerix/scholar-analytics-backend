import { describe, expect, it } from 'vitest';
import { checkHealth } from './health.ts';

const fixedNow = () => new Date('2026-12-29T10:00:00.000Z');

describe('checkHealth', () => {
  it('reports healthy when the database answers', async () => {
    const report = await checkHealth(
      async () => 1,
      fixedNow,
      () => 12.4,
    );
    expect(report).toEqual({
      status: 'healthy',
      database: 'connected',
      uptimeSeconds: 12,
      time: '2026-12-29T10:00:00.000Z',
    });
  });

  it('reports degraded when the database is unreachable', async () => {
    const report = await checkHealth(
      async () => {
        throw new Error('connection refused');
      },
      fixedNow,
      () => 0,
    );
    expect(report.status).toBe('degraded');
    expect(report.database).toBe('unreachable');
  });
});
