# Deployment, backups and maintenance

## 1. Run with Docker (any server with Docker)
```
cp .env.example .env        # fill in the values (see .env.example)
docker compose up -d --build
docker compose logs -f app  # watch it start
```
Open `http://SERVER:5000/`. Put a https front (Caddy, nginx or the host's own https) in front for real use.
Update: `git pull && CACHEBUST=$(date +%s) docker compose up -d --build`.
Stop: `docker compose down` (data is in Atlas, or in the `mongo-data` volume with the `localdb` profile; `down` does not delete it, `down -v` does).

## 2. Render (Docker)
Service > Settings > Runtime = Docker. Environment = the variables in `.env.example`. Manual Deploy > *Clear build cache & deploy* to pick up newer pages.
Set `FRONTEND_URL` to the address people open, and `SA_PASSWORD` for the superadmin.

## 3. Environment variables
See `.env.example`: every variable has a comment. Required: `MONGO_URI`, `JWT_SECRET`, `FRONTEND_URL`. Everything else turns a feature on (email, SMS, AI lessons, file storage).

## 4. Backup (database)
Atlas: turn on *Cloud Backup* (paid tiers) or take your own dump regularly:
```
mongodump --uri "$MONGO_URI" --gzip --archive=scholar-$(date +%F).gz
```
Keep copies away from the server. Back up the storage bucket (designs, notes, saved lessons) with your storage provider's versioning or `rclone sync`.

## 5. Restore
```
mongorestore --uri "$MONGO_URI" --gzip --archive=scholar-YYYY-MM-DD.gz --drop   # replaces the collections in the dump
```
Test a restore into a separate empty database first. `--drop` replaces data: do not run it against the live database unless you mean to.

## 6. Troubleshooting
- *Cannot connect to the database*: check `MONGO_URI` and Atlas Network Access. If the certificate check refuses a valid Atlas address, set `MONGO_TLS_INSECURE=true` temporarily, tell the maintainer, and remove it.
- *Everyone signed out*: `JWT_SECRET` changed, or a password was changed (that user only).
- *School cannot use the app*: the school is locked or its subscription ended (superadmin > schools).
- *Page cannot be reached on some phones*: the provider's DNS cannot find the site. Use the Android app (it uses secure DNS) or set Private DNS to `dns.google`.
- *First request slow*: a free Render server sleeps when idle.
- Health: `GET /api/health` shows `database: connected`.

## 7. Maintenance
- Monthly: `npm audit --omit=dev`, update, run `npm test`, deploy.
- Rotate keys when staff leave. Review superadmin and admin users.
- Run `npm test` before every merge (also run by GitHub on each pull request).

## 8. Rollback
Every change is a git commit. To undo a bad deploy: Render > Deploys > pick the previous good one > Rollback (or `git revert` the merge and deploy).
The `passwordChangedAt` field added to users is optional: older code ignores it, so rolling back needs no data change.
