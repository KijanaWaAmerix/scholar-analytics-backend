# Scholar Analytics (clean-room rebuild)

School management for CBC Junior Secondary Schools in Kenya: learners, classes, exams and marks,
report cards, promotion, SMS, notices, and curriculum tools (schemes of work, lesson plans, records of work).

This is a fresh codebase. It shares no code, data or database with the original Scholar Analytics system,
which is used only as a read-only reference for features and business rules.

## Stack

| Part               | Choice                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| App                | SolidJS 2.0 with `@solidjs/vite-plugin` in start mode (pages, server functions, API routes, Node server: no Express) |
| Language and build | TypeScript (strict), Vite 8, Node.js 24, pnpm                                                                        |
| UI                 | Tailwind CSS 4, Solid UI components (`solidui-cli`)                                                                  |
| Data               | PostgreSQL 16, one shared database, `school_id` on tenant tables, Drizzle ORM, row-level security (milestone 2)      |
| Validation         | Zod                                                                                                                  |
| Files              | Backblaze B2 through its S3-compatible API (private bucket, signed URLs)                                             |
| SMS                | Ping Africa                                                                                                          |
| Background work    | A separate Node worker process on the same database                                                                  |
| Tests              | Vitest, Playwright, Testcontainers                                                                                   |

## Status

| Milestone                                                 | State       |
| --------------------------------------------------------- | ----------- |
| 1. Scaffold, tooling, Docker, Postgres                    | done        |
| 2. Schema, RLS, auth and sessions                         | next        |
| 3 to 8. Features, worker, R2, UI, tests, deployment guide | not started |

## Run it on your computer

You need Node.js 24, pnpm 10 and a PostgreSQL 16 database.

```
pnpm install
cp .env.example .env        # set DATABASE_URL and SESSION_SECRET (openssl rand -base64 32)
pnpm dev                    # http://localhost:3000
pnpm worker                 # in a second terminal: the background worker
```

Quick database for development: `docker run -d --name scholar-pg -e POSTGRES_USER=scholar -e POSTGRES_PASSWORD=scholar -e POSTGRES_DB=scholar -p 5432:5432 postgres:16`

## Commands

| Command                                | What it does                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm dev`                             | Dev server with hot reload                                                                        |
| `pnpm build`                           | Production build into `dist/`                                                                     |
| `pnpm start`                           | Run the production server (`dist/server/node.js`)                                                 |
| `pnpm worker`                          | Run the background worker                                                                         |
| `pnpm typecheck`                       | TypeScript check                                                                                  |
| `pnpm lint` / `pnpm format:check`      | Lint and formatting                                                                               |
| `pnpm test`                            | Unit and component tests                                                                          |
| `pnpm test:e2e`                        | Playwright smoke tests against a running build (set `E2E_BASE_URL`, or let it start `pnpm start`) |
| `pnpm db:generate` / `pnpm db:migrate` | Create and apply SQL migrations                                                                   |

## Run everything with Docker

```
cp .env.example .env         # fill in POSTGRES_PASSWORD and SESSION_SECRET
docker compose up -d --build # postgres, migrate (once), app, worker
curl http://127.0.0.1:3000/api/health
```

The app listens on `127.0.0.1:3000` only. Put Caddy or Nginx in front for HTTPS.

## Rules for this project

- Never commit secrets. `.env.example` lists every setting with no real values.
- The Solid 2 conventions in `AGENTS.md` are not React: read them before writing components.
- Stack changes need approval first.
