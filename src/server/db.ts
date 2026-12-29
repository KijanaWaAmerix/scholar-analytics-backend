// The web app's database handle, as a server-only module: importing it from code that
// could reach the browser bundle fails the build.
import 'server-only';
import { env } from 'virtual:solid-env/server';
import { createDatabase, type Database } from '../db/client.ts';

let instance: Database | undefined;

export function getDb(): Database {
  instance ??= createDatabase(env.DATABASE_URL);
  return instance;
}
