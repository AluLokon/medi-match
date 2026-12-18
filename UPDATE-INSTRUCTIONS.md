# MEDI-MATCH AI update package

## Files included

Replace these files in the existing project (do not create a new project):

- `server.js`
- `pgx.js` (the existing application uses JavaScript; there is no `pgx.ts` in the supplied project)
- `test.js`
- `public/index.html`
- `public/admin.html`
- `public/clinician.html`

Keep your existing `package.json`, `package-lock.json`, `.env`, database and Render/Supabase environment variables. Do not include `.env` or credentials in Git or this ZIP.

## Local verification

From the project root, run:

```powershell
npm test
npm start
```

The supplied test suite was run with Node 22.16.0: 18 tests passed, 0 failed. The inline browser JavaScript also passed `node --check`.

## Medication / rule-engine scope

The dropdown offers exactly: Clopidogrel, Omeprazole, Pantoprazole, Codeine, Azathioprine, Fluorouracil and Warfarin.

- CYP2C19: only the existing verified rules for clopidogrel, omeprazole and pantoprazole are enabled.
- Codeine/CYP2D6, Azathioprine/TPMT or NUDT15, Fluorouracil/DPYD, and Warfarin/CYP2C9 or VKORC1 produce gene-specific phenotype/activity or sensitivity information only. They do not produce drug-specific recommendations or doses.
- Azathioprine requires combined TPMT and NUDT15 interpretation; the current workflow assesses one gene at a time, so a single-gene result is explicitly partial.
- Warfarin algorithms may also use CYP4F2 and clinical variables; the app does not calculate a dose.
- Unsupported gene/medication pairs, unknown alleles and indeterminate diplotypes do not receive fabricated recommendations.

## Clinical safety

This remains an educational prototype, not a diagnostic or prescribing system. The supported allele lists are limited and are not comprehensive sequencing interpretation. Use synthetic data for demos. A qualified clinician/pharmacist and validated laboratory interpretation are required for any real-world use.
