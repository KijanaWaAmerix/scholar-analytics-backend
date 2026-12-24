# Security guide

## What the server enforces
- **Login:** passwords are hashed (bcrypt, 12 rounds). Logins are tokens signed with `JWT_SECRET` (HS256 only), valid `JWT_EXPIRE` (default 2 days).
  Changing a password (yourself, by an admin, or by reset) ends all older logins on all devices.
- **Roles:** `superadmin`, `admin`, `teacher`, `librarian`. Every route checks the role on the server, not only in the website.
- **School isolation:** every school record is looked up with the user's school. A **locked or suspended school is stopped on every school route** (code `SCHOOL_LOCKED`).
- **Input:** database operators (`$...`, dotted keys, `__proto__`) are removed from every request. `<` and `>` are removed from names and titles.
  Login and reset accept text only.
- **Brute force:** login attempts are limited per account (10 failed per 15 minutes), reset codes per account, general traffic per signed-in user.
- **Headers:** the API sends Helmet headers. Pages served by the Docker image send a content-security policy (no scripts, styles, images or connections from other websites, no framing), nosniff, referrer policy and HSTS over https.
- **Errors:** in production a server error returns a generic message; the details stay in the server log.
- **Database:** TLS certificate and host-name checks are ON. Emergency rollback: set `MONGO_TLS_INSECURE=true`, then fix the cause and remove it.
- **Superadmin account:** signs in at `/pages/sa-login.html` with its email and password. Passwords are never kept in the code (the old default password was removed from `createSuperAdmin.js`; the script now needs `SA_PASSWORD` in your shell when you create the account).

## Your part
- Keep `.env` and Render settings private. Rotate `JWT_SECRET`, database and storage keys if they were ever shared.
- Atlas: restrict **Network Access** to your server's addresses where you can, give the app user only the rights it needs, keep backups on.
- Use long passwords for admins; superadmin 14+ characters.
- Keep the superadmin page address to yourself.

## Known remaining risks
- **MongoDB driver / Mongoose advisories (2 critical in `npm audit`).** The fix is a major upgrade to Mongoose 9 that needs a full test against a real database before it goes live.
  Reduced by: certificate checks restored, database operators stripped from all input. Plan: upgrade in a branch, run the integration suite against a test database.
- **Login token in the browser's storage.** If a page ever shows unescaped text a script could read it. Mitigated by escaping all names in the pages, removing `<` `>` from names, and the content-security policy (blocks sending data to other sites). A later step is moving the token to an httpOnly cookie.
- **Pages use inline scripts**, so the content-security policy must allow `'unsafe-inline'` for scripts until they are moved to files.
- **No server-side cancel of one login** (only password change or expiry ends it).
- **Spreadsheet library (`xlsx`)** comes from the vendor's own download address, not the npm registry, so `npm audit` cannot check it. It is optional and only used for marks import.
