# MEDI-MATCH AI

Educational pharmacogenomics web app. Enter a CYP2C19 genotype, pick a medicine, get the CPIC guideline statement, plus an optional AI plain-language explanation.
No npm install needed. Only Node.js 22.5 or newer.

## Run
1. Install Node.js 22.5+ from nodejs.org
2. In this folder: `node server.js`
3. Open http://localhost:3000

## Optional: AI explanations
Copy `.env.example` to `.env` and put your Anthropic API key in `ANTHROPIC_API_KEY`. Restart the server.
Without a key the app says "AI explanation unavailable". It never fakes one.

## Test
`node --test`

## Health check
http://localhost:3000/api/health

## How it works
- `pgx.js`: rule engine (no AI). Every rule cites its CPIC guideline: clopidogrel (2022), omeprazole and pantoprazole (PPI 2021), citalopram and escitalopram (SSRI 2023), voriconazole (2016, adults)
- `server.js`: API, login, SQLite database (`data.db`), AI call
- `public/index.html`: the interface
- Sertraline and amitriptyline are switched off because CPIC also uses CYP2B6 / CYP2D6 for them.
- Before a real demo, have a pharmacist compare the rules in `pgx.js` with the CPIC tables.

## Deploy
Needs a host that runs Node 22.5+ with a persistent disk (Render, Railway, Fly.io, or a VPS). Set `NODE_ENV=production` and put the app behind HTTPS.
Static-only hosts (Netlify, GitHub Pages) will not work.

Educational prototype. Not medical advice.


## Additional gene modules (educational phenotype interpretation)

The application includes limited CYP2D6 and CYP2C9 genotype-to-phenotype modules in addition to the existing CYP2C19 drug-guideline module. These new modules intentionally do not issue drug-specific recommendations. CYP2D6 currently recognizes *1, *2, *3, *4, *5, *6, *9, *10, *17, *29 and *41; it accepts numeric copy notation such as *1x2, but complex structural variants, hybrid alleles, phasing and unknown copy number are not fully modeled. CYP2C9 currently recognizes *1, *2 and *3 only. Unsupported alleles are rejected rather than assumed normal.

References: CPIC CYP2D6 phenotype translation (2023 guideline) https://pmc.ncbi.nlm.nih.gov/articles/PMC10564324 ; PharmVar CYP2D6 structural variation guidance https://pmc.ncbi.nlm.nih.gov/articles/PMC10840842 ; CPIC CYP2C9 and NSAID guideline https://doi.org/10.1002/cpt.1830 . Always check current CPIC and PharmVar materials before interpreting real test results.

MEDI-MATCH PREMIUM HERO UPDATE

1. Extract this ZIP.
2. Copy public/index.html into your project's public/ folder, replacing the existing index.html.
3. No server.js or image asset changes are required for this version.
4. Keep your .env file unchanged and private.
5. Run npm test, then npm start to verify locally.
