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
