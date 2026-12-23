# Scholar Analytics: one image that serves the web pages AND the API on one address.
# Build:  docker build -t scholar-analytics .
# Run:    docker run -p 5000:5000 --env-file .env scholar-analytics

# ---- 1. fetch the web pages (the frontend repository) ----
FROM alpine/git AS site
ARG FRONTEND_REPO=https://github.com/KijanaWaAmerix/scholar-analytics-frontend.git
ARG FRONTEND_REF=main
# a changing value here makes Docker fetch the newest pages on every build
ARG CACHEBUST=0
RUN git clone --depth 1 --branch "$FRONTEND_REF" "$FRONTEND_REPO" /site && rm -rf /site/.git

# ---- 2. the server ----
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
COPY --from=site /site ./site
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://localhost:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
