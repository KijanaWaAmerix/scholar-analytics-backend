# Scholar Analytics: one image, three jobs. The same image runs the web app, the worker
# and the one-off migration, with a different command each (see docker-compose.yml).
#   docker build -t scholar-analytics-next .

# ---- build ----
FROM node:24-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# The build validates the env schema, so give it throw-away values (real ones are read at boot).
RUN DATABASE_URL=postgres://build:build@localhost/build SESSION_SECRET=build-time-placeholder-build-time-placeholder pnpm build

# ---- production dependencies only ----
FROM node:24-slim AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---- run ----
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# The worker and the migration run TypeScript directly (Node 24 strips the types).
COPY src/db ./src/db
COPY src/worker ./src/worker
COPY drizzle ./drizzle
USER node
EXPOSE 3000
ENV PORT=3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server/node.js"]
