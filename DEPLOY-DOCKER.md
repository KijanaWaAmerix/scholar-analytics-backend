# Running Scholar Analytics with Docker (one address for pages and API)

The image serves the web pages and the API from the same server, so people only ever open one link.

## On Render
1. Render dashboard → your API service → **Settings** → **Runtime**: change to **Docker** (Dockerfile path `./Dockerfile`).
2. Keep all existing environment variables (MONGO_URI, JWT_SECRET, STORAGE_*, ...). Nothing new is required.
3. **Manual Deploy** → *Clear build cache & deploy* (this also fetches the newest pages from the frontend repo).
4. Share this link: `https://scholar-analytics-api.onrender.com/` (opens the login page).

To publish a page change later: push to the frontend repo, then redeploy the Render service (the build pulls the newest pages).

## Locally
```
docker build -t scholar-analytics --build-arg CACHEBUST=$(date +%s) .
docker run -p 5000:5000 --env-file .env scholar-analytics
```
Open http://localhost:5000/

## Settings
- `FRONTEND_REF` (build arg): which frontend branch to bake in (default `main`).
- `SITE_DIR` (env): folder holding the pages (default `./site`). If it is missing the server runs as API only, as before.
