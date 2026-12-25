# Scholar Analytics: one image that serves the web pages AND the API on one address.
# Build:  docker build -t scholar-analytics .
# Run:    docker run -p 5000:5000 --env-file .env scholar-analytics

# ---- 1. fetch the web pages (the frontend repository) ----
FROM alpine/git AS site
ARG FRONTEND_GIT=https://github.com/KijanaWaAmerix/scholar-analytics-frontend.git
# main = always the newest pages. To freeze a release, set FRONTEND_REF to a tag or a full commit id.
ARG FRONTEND_REF=main
# BuildKit looks up the exact commit behind FRONTEND_REF on EVERY build and uses it as the cache key,
# so a rebuild can never reuse an older copy of the pages (no cache-busting tricks needed).
ADD --keep-git-dir=true ${FRONTEND_GIT}#${FRONTEND_REF} /site
# Record which commit went into the image (shown by /api/health as "frontend")
RUN git -C /site rev-parse HEAD > /site/BUILD_SHA \
 && echo "Frontend pages: ${FRONTEND_REF} @ $(cat /site/BUILD_SHA)" \
 && rm -rf /site/.git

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
