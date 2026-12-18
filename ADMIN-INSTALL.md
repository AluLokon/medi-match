# MEDI-MATCH AI — Super Admin panel

## Files
- Replace your project-root `server.js` with the supplied `server.js`.
- Add `public/admin.html` (create the `public` folder if needed).
- Replace `test.js` with the supplied `test.js` if you want the new Super Admin regression test.
- Keep your current `pgx.js`, `public/index.html`, and `package.json`. The supplied package.json configuration already has the required `pg` dependency; no new npm package is needed.

## Render environment variables
Add these in Render → your service → Environment:
- `ADMIN_EMAIL` = a new dedicated admin email address
- `ADMIN_PASSWORD` = a new, strong, unique password (at least 16 characters recommended)

Do not put these values in source code, `public/`, `.env.example`, or GitHub. Do not reuse a password that was previously pasted into a chat or committed. Keep `.env` in `.gitignore`.

After deployment, open `https://YOUR-RENDER-SERVICE.onrender.com/admin`.

## Included
- Separate Super Admin sign-in and `admin_sid` session cookie (4-hour expiry).
- Backend authorization for every `/api/admin/*` data endpoint.
- Dashboard totals for accounts, patients, assessments, hospitals, admissions and therapies.
- Cross-account patient/genetic-profile view, admission list, therapy list, hospital list and audit-log view.
- Administrative views are written to the existing audit log.
- PostgreSQL and SQLite schema creation for hospitals, admissions, therapies and admin sessions.

## Important scope / safety
This version is an administrative oversight and read-only records panel. It does not yet provide hospital creation, patient assignment, admission entry, or clinician therapy-edit screens. Those need separate role-based clinician permissions and audited write endpoints. Existing user registration/login and patient workflows remain separate.

The app currently stores patient and genetic information. Use synthetic demo records until privacy, security, consent, retention and applicable legal requirements have been reviewed. Admin access is powerful and should be limited to a trusted operator.

## Test
Run with Node 22.5+:
```powershell
npm test
```
The included test suite was run on Node v22.16.0: 15 tests passed, 0 failed.
