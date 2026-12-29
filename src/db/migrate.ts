// Applies the SQL migrations in ./drizzle to the database named by DATABASE_URL.
// Run with: pnpm db:migrate   (or the `migrate` service in docker-compose.yml)
import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

if (!existsSync('./drizzle/meta/_journal.json')) {
  console.log('No migrations yet (they arrive in milestone 2). Nothing to apply.');
  process.exit(0);
}

const sql = postgres(url, { max: 1 });
try {
  await migrate(drizzle(sql), { migrationsFolder: './drizzle' });
  console.log('Migrations applied');
} finally {
  await sql.end({ timeout: 5 });
}
