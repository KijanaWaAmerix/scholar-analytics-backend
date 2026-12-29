// Database client factory. Shared by the web app and the worker process, so it must
// not import anything framework-specific. Relative imports carry the .ts extension
// because the worker runs this file directly with Node's native TypeScript support.
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Database = ReturnType<typeof createDatabase>;

export function createDatabase(url: string, options: { max?: number } = {}) {
  const sql = postgres(url, {
    max: options.max ?? 10,
    // postgres.js returns NUMERIC (scores, money) as exact strings, never floats.
    idle_timeout: 30,
    connect_timeout: 10,
  });
  const db = drizzle(sql, { schema });
  return Object.assign(db, {
    /** Cheap round trip used by the health check. */
    ping: async () => {
      await sql`select 1`;
    },
    /** Close every connection (worker shutdown, tests). */
    close: () => sql.end({ timeout: 5 }),
    sql,
  });
}
