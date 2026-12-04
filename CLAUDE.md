# Hangout hours (CLAUDE.md)

Read this file and `README.md` before changing anything.

## What it is
A small installable web app (PWA) for The Hangout Climbing staff (Ross, Baz, Patrick) to plan the rota, log hours, work out pay and track out-of-pocket costs.

- **Live:** https://rlmck.github.io/hangout-hours/ (GitHub Pages, repo `rlmck/hangout-hours`, branch `main`)
- **Backend:** Supabase free tier, project `hangout-hours` (London). Postgres + Auth only. No Storage, no Edge Functions.
- **Staff data only.** No customer data. Nothing here touches SimplyBook or any other Hangout system.
- The old Google Apps Script version (`Code.gs`, `Index.html`) is archived outside this repo. Don't change it.

## Hard rules
- **Plain HTML, CSS and vanilla JS. No build step, no framework, no npm dependencies** in the app. Editing the files in a text editor must be enough.
- **All data access goes through `api.js`.** Screens in `app.js` never call Supabase directly. Keep function names and return shapes stable so the backend can be swapped (e.g. to Google Sheets).
- **Permissions live in the database** (Row Level Security in `setup/schema.sql`), not just the app. Any change to who can do what is a schema change.
- `setup/schema.sql` must stay **safe to re-run and never delete data**.
- After any permission or schema change, run `node setup/check.mjs` against the live database.
- **Never commit or print secrets:** `setup/*.local.*` (PINs, DB login), `setup/.token`, Supabase access tokens. The key in `config.js` is the public one and is fine.
- **Pushing to `main` puts it live.** Ross's rule (Dec 2026): Claude commits and pushes straight to `main` itself; no need to wait for Ross to test.
- Don't change live data or the live Supabase project without Ross saying so.
- Maintainable by one volunteer in a few hours a week. Cheap and reversible.
- **British English** in all copy and docs.

## Where things are
| File | What it is |
| --- | --- |
| `index.html` | Layout and styles (colour variables per person) |
| `app.js` | Screens and logic. `PEOPLE`, `CATS`, `PATTERNS` (shift hours by date), `RATES` (pay rates by date) |
| `api.js` | All data access |
| `export.js` | CSV downloads and "Export all data" |
| `config.js` | Supabase URL + public key |
| `sw.js`, `manifest.json`, `icons/` | Installable/offline. Bump `CACHE` in `sw.js` if phones get stuck on an old version |
| `setup/schema.sql` | Tables and permissions |
| `setup/provision.mjs` | Builds/updates the Supabase project, users, PINs, imports `seed.json` |
| `setup/check.mjs` | Tests live permissions |

## Changing things
- **Shift hours:** add one line to `PATTERNS` in `app.js` with the start date. Never edit old lines (keeps past totals unchanged).
- **Pay rates:** add one line to `RATES` in `app.js` with the start date. Never edit old lines (keeps past pay unchanged). Only shifts and events are paid; other work is sweat equity.
- **Adding a person:** follow "Add a person" in `README.md` (database constraints, `PEOPLE`, colours, `schema.sql`, `provision.mjs`).
- Update `README.md` when behaviour changes.

## Working style
- Keep answers short. Lead with the answer.
- For anything bigger than a small fix, say the plan first and wait for Ross's OK.
- Give terminal commands for **Git Bash on Windows**, and say which folder to run them in.
- When done, list the files changed and the exact commit/push commands.
