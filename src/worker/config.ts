import { z } from 'zod';

// The worker runs outside Vite, so it reads process.env itself (same variable names as env.ts).
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  WORKER_POLL_SECONDS: z.coerce.number().int().min(1).max(3600).default(10),
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadWorkerConfig(source: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid worker environment: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
