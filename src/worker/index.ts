// Background worker: a separate Node process that shares the web app's database.
// Later milestones add the job queue here (scheduled tasks, bulk SMS, imports,
// report and PDF generation). Milestone 1 provides the process, config, polling loop
// and clean shutdown.
import { createDatabase } from '../db/client.ts';
import { loadWorkerConfig } from './config.ts';

const config = loadWorkerConfig();
const db = createDatabase(config.DATABASE_URL, { max: 3 });

let stopping = false;
let wake: (() => void) | undefined;

function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal} received, shutting down`);
  wake?.();
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

console.log('[worker] started');
while (!stopping) {
  try {
    await db.ping();
    // Milestone 6: claim and run due jobs here.
  } catch (error) {
    console.error(
      '[worker] database not reachable:',
      error instanceof Error ? error.message : error,
    );
  }
  await sleep(config.WORKER_POLL_SECONDS * 1000);
}

await db.close();
console.log('[worker] stopped');
