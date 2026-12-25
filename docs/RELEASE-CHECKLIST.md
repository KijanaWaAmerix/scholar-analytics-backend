# Release checklist (before giving the app to schools)

Status as of 25 Dec 2026. "Automated" means it runs on GitHub for every pull request, against a real MongoDB.

| # | Check | Status | How |
|---|-------|--------|-----|
| 1 | Two critical dependency advisories | Fixed in PR "Upgrade Mongoose 8 to 9": `npm audit` shows 0 vulnerabilities | Automated tests pass on Mongoose 9. **Also run the staging check below** before it goes live |
| 2 | Query sanitising | Fixed and tested. The student search was used as a pattern; it is now escaped. Operator keys (`$gt`, `$ne`, `$regex`) are stripped | Automated: `tests/integration/flows.test.js` |
| 3 | Docker always gets the intended frontend | The image fetches the exact commit behind `FRONTEND_REF` on every build, records it in `/api/health` (`frontend`) | Automated: image is built, started and its frontend commit compared with `main` |
| 4 | Multi-school data isolation | Tested with two schools. Found and fixed: marks could be saved for another school's learner, subject or class | Automated: `tests/integration/isolation.test.js` |
| 5 | Login, reset, marks, results, reports, uploads | Login, one-device rule, password reset, marks entry, results ranking, closed exams: automated. **Report card PDFs and file uploads (Backblaze) are NOT automated**: test by hand | See "By hand" |
| 6 | Backups and restore | `scripts/backup.js` and `scripts/restore.js`, tested: a restored database is identical. **Still to do: take a real backup of Atlas and restore it into a spare database** | See "Backups" |
| 7 | Real phones and computers | **Cannot be automated.** See "By hand" | |

## Staging check (do once before merging the Mongoose upgrade)
1. In Atlas make a free spare cluster (or a second database on the same cluster).
2. Run the backup script against production, restore into the spare one (see Backups).
3. Start the app locally or on a second Render service with `MONGO_URI` pointing at the spare copy.
4. Log in as a school admin, open students, marks, results and a report card. Compare with production.
5. If everything matches, deploy to production. Rollback: redeploy the previous commit.

## Backups
- Atlas **free (M0) clusters have no automatic backups**. Check your cluster's *Backup* tab. If it says backups are unavailable, take your own:
  ```
  MONGO_URI='mongodb+srv://...' BACKUP_PASSPHRASE='long secret phrase' node scripts/backup.js
  ```
  This writes one encrypted file. Keep it on your own computer or private cloud storage. Do not put it in a public repository.
- Restore into an **empty** database: `MONGO_URI='...' BACKUP_PASSPHRASE='...' node scripts/restore.js file.enc`
  It refuses to touch a database that already has data unless you add `--replace`.
- After a restore, start the app once: it rebuilds the indexes by itself.
- Rehearse the restore once now, then weekly backups.

## By hand (phones and computers)
Do this on the deployed address, with a test school, on: one Android phone on mobile data, one Android phone on Wi-Fi, one Windows PC (Chrome and Edge).
- Login, logout, wrong password, forgot password (email arrives, link works once).
- Second login on another device signs the first one out.
- Add a learner, enter marks for a class, view results, download a report card PDF, print it.
- Excel import of marks. Upload a library file or logo (Backblaze) and open it again.
- Scheme of work PDF download.
- Lock the test school from the SuperAdmin panel: school users see the suspended screen.
- Android app: install the APK, log in, upload a file, download a PDF.
