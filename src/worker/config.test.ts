import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config.ts';

describe('loadWorkerConfig', () => {
  it('reads the database url and applies the default poll interval', () => {
    const config = loadWorkerConfig({ DATABASE_URL: 'postgres://x' });
    expect(config).toEqual({ DATABASE_URL: 'postgres://x', WORKER_POLL_SECONDS: 10 });
  });

  it('rejects a missing database url', () => {
    expect(() => loadWorkerConfig({})).toThrow(/DATABASE_URL/);
  });

  it('rejects a poll interval that is out of range', () => {
    expect(() =>
      loadWorkerConfig({ DATABASE_URL: 'postgres://x', WORKER_POLL_SECONDS: '0' }),
    ).toThrow();
  });
});
