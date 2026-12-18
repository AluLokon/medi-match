# MEDI-MATCH AI pharmacogenomics update

## Replace these existing files

1. `server.js` -> replace project-root `server.js`.
2. `pgx.js` -> replace project-root `pgx.js`.
3. `public/index.html` -> replace project `public/index.html`.
4. `test.js` -> replace project-root `test.js`.

No new runtime source file is required. Keep your existing `package.json`, `package-lock.json`, `.env`, Supabase/Render environment variables, and database as they are. Never upload `.env` or secrets.

## Local verification (PowerShell, from project root)

```powershell
git diff --check
npm test
```

All 14 tests passed in the supplied test run. If your local Node version is older than 22.5, update Node before testing.

## Commit and push only after tests pass

```powershell
git add server.js pgx.js public/index.html test.js
git commit -m "Expand pharmacogenomic gene modules and genotype builder"
git push origin main
```

## Safety scope

The new CYP2D6, CYP2C9, TPMT, NUDT15, DPYD and VKORC1 modules provide educational phenotype/activity or sensitivity interpretation only. They do not calculate medication doses or prescribe/change/stop medicines. Warfarin requires both CYP2C9 and VKORC1 plus clinical variables; the app deliberately does not calculate a warfarin dose. The configured allele sets are selected examples, not comprehensive sequencing interpretation. Confirm current CPIC/PharmVar tables and test-lab allele coverage before interpreting any real patient's results.
