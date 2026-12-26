# OptiStock — optical shop management (inventory, stock, customers, sales)

A small Progressive Web App (PWA) for counting the glasses in an optical shop, location by location.
The interface is in French. It runs entirely on the phone. There is no server, account, cloud or tracking.

- **Counting:** count each location (E1–E4, D1-S1 … D6-S4, plus any you add) by brand, target and type, then press *Terminer et enregistrer la zone*.
- **Calculator:** filter by brand, target and type (each with an "all" option). Totals come **only from completed locations**.
- **History:** every inventory is kept. Starting a new inventory never deletes old ones.
- **Reports:** Excel (.xlsx, 6 worksheets) and PDF, both created on the device.
- **Backup:** manual backup and restore, with an optional encrypted backup (a separate password, used only for that file).
- **Offline:** works without internet after the first visit.

Size: about 200 KB of source code. There are **no runtime dependencies and no build step**.

---

## v1.9 (step 5): clients and glasses references

- **Clients** tab: list, search, add/edit (name, phone, address, birth date), archive. Each client page shows their orders and their **glasses references** (brand + model text, date, note, optional linked order). No prices; prescriptions stay hidden.
- **Run once in Supabase** (SQL Editor → New query → Run): `supabase/migrations/2026-12-27-taches-et-references.sql` (allows tasks and references; deletes and changes nothing; replaces the tasks script).

## v1.8 (step 4): dashboard

- **Accueil** shows, in order: shop information (name, owner, email, phone, address — Paramètres › Informations du magasin), important figures, **Travail en attente** (orders not yet delivered or cancelled, and manual tasks), and the last 10 activities with date and time.
- **Commandes** tab: simple custom orders (customer, description, dates, status: En attente, En préparation, Prête, À livrer, Livrée, Annulée). No prices or payments.
- Tasks need the SQL script described in v1.9 below/above (`2026-12-27-taches-et-references.sql`).

## v1.8 (step 3): welcome page and sign-in

- When nobody is signed in on a device, the app opens on the welcome page: **Se connecter** (shop name, city, password, "Mot de passe oublié ?") or **Créer un compte** (with a recovery email). Internal pages are protected.
- Devices already signed in open directly; you stay signed in until "Se déconnecter".
- Tests: inventory/stock suites run on a copy with an empty `js/config.js` (local mode); account suites (`e2e-accounts`, `e2e-upgrade`, `e2e-shop-sync`) on a copy configured with `node tools/configure-cloud.mjs https://demo-project.supabase.co sb_publishable_TESTKEY` (fake server).

## v1.7 (step 1): inventory → stock

- Closing an inventory shows **Compté / En stock / Nouveau / Écart**, then updates the stock in one step. Closing again never doubles anything.
- While an inventory is open, each entry or sale asks whether its location was already counted.
- Products not found during the inventory keep their stock, marked "non trouvé" (button "Retrouvé").
- An inventory closed with an older version is offered once on the Stock page ("Mettre à jour le stock").
- The most recent closed inventory can be reopened ("Rouvrir l'inventaire") to add, correct or delete lines, then closed again; only the difference reaches the stock. Not possible once a newer inventory has started.

## 1. Project structure

```
index.html              single page, strict Content-Security-Policy
manifest.webmanifest    install information for Android
sw.js                   service worker (offline cache) — CACHE_VERSION
css/app.css             styles
js/version.js           APP_VERSION (must equal CACHE_VERSION in sw.js)
js/db.js                IndexedDB wrapper (atomic transactions)
js/store.js             data rules (validation, archiving, sessions, entries)
js/calc.js              pure calculation functions (unit-tested)
js/reports.js           report model + Excel/PDF rendering
js/xlsx.js, js/zip.js   minimal XLSX writer/reader
js/pdf.js               minimal PDF writer
js/backup.js            backup format, validation, AES-GCM encryption
js/csv.js               brand list import (CSV / text)
js/views-*.js, ui.js    screens
tests/                  unit tests (node) and browser tests (Playwright)
docs/GUIDE-UTILISATEUR.md   user guide for employees (French)
DECISIONS.md            design decisions to review
```

## 2. Run locally

Any static file server works. The app must be served over `http://localhost` or `https://` (service workers and `crypto` require it):

```bash
python3 -m http.server 8765
```

Open http://localhost:8765/.

## 3. Tests

Unit tests (calculations, Excel/PDF output, backup validation and encryption) need only Node.js 18+:

```bash
npm test
```

Browser tests (the full workflow, exports, backup/restore, offline mode, storage errors) need Playwright and Chromium, Python 3 with `openpyxl`, and `pdftotext`. Start the server first, then:

```bash
npm run test:browser
```

Test output (generated sample files) goes to `tests/output/`, which git ignores.

## 4. Deploy (HTTPS hosting of static files)

The app is a set of static files. It needs an **HTTPS** address so Android can install it and it can work offline. Whatever host you use, the published app itself is reachable by anyone who knows the address. That is harmless: the inventory data is only on each phone, never on the server.

**Chosen setup: public repository + GitHub Pages (free).** Only the code is public. Free GitHub Pages needs a public repository; a private repository would need a paid GitHub plan ([GitHub's Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages)).

**Option A: GitHub Pages** (chosen)
0. Make the repository public: **Settings → General → Danger Zone → Change repository visibility → Make public**.
1. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
2. After a minute the app is at `https://manarbnc-coder.github.io/optical-inventory-calculator/`.
3. The `.nojekyll` file tells GitHub Pages to serve the files exactly as they are.

**Option B (not used): a free static host that accepts private repositories** (for example Cloudflare Pages or Netlify)
1. Create an account and connect it to this GitHub repository.
2. Build command: *none*. Output / publish directory: `/` (the repository root).
3. Every push to `main` republishes the app automatically. Keep the address the host gives you (see section 6).

Whichever option you choose, keep the repository free of real shop data (see section 7).

## 5. Install on Android

1. Open the app URL in **Chrome** on the phone (with internet, the first time only).
2. Tap the **⋮** menu, then **Installer l'application** (or **Ajouter à l'écran d'accueil**).
3. Open the app once from the new icon. It is now cached and works **without internet**.
4. In the app, the home screen offers to make a first backup.

## 6. Update the app without losing data

Inventory data is stored in the phone's IndexedDB, separately from the app files. Updating the code never touches it.

1. Make the code change.
2. Increase the version in **both** `js/version.js` (`APP_VERSION`) and `sw.js` (`CACHE_VERSION`), e.g. `1.0.0 → 1.0.1`. The unit tests fail if they differ.
3. If you added a new file to `js/`, add it to the `ASSETS` list in `sw.js`. A unit test checks this.
4. Run the tests, then commit and push. GitHub Pages republishes automatically.
5. On the phone, the next time the app is opened **with internet**, a blue banner says *Une nouvelle version est disponible* → tap **Mettre à jour**.

Rules that keep data safe:
- **Keep the same web address (domain).** Browser storage belongs to the domain. On `github.io`, storage belongs to `https://<user>.github.io` as a whole, so renaming the repository keeps the data, but changing the GitHub user name or switching host (for example from GitHub Pages to Netlify) does not. To move, make a backup first and restore it on the new address.
- Database changes must only **add** to the database (see `js/db.js`). Never delete or rename existing stores.
- Make a backup before installing a major update.

## 7. Repository size

The repository is about half a megabyte. To check:

```bash
git count-objects -vH
```

`size-pack` is the size of the committed history. On GitHub, `gh api repos/<user>/<repo> --jq .size` gives the size in KB.

What keeps it small:
- No `node_modules`, no build output, no dependencies.
- `.gitignore` blocks exports (`*.xlsx`, `*.pdf`, `*.csv`), backups (`sauvegarde*.json`, `*.chiffree.json`) and test output.
- **Never commit real shop data**: no backups, exports or customer files.

## 7b. Store accounts (optional, v1.3.0)

Off until configured. Setup steps: [docs/SUPABASE-SETUP.md](docs/SUPABASE-SETUP.md). Then:

```bash
node tools/configure-cloud.mjs https://<project>.supabase.co <public anon/publishable key>
```

Extra tests: `tests/sql/run.sh <psql connection options>` (security rules on a local PostgreSQL) and `tests/e2e-accounts.mjs` (run against a copy configured with `https://demo-project.supabase.co sb_publishable_TESTKEY`, see the top of that file).

### OptiStock — current version (v1.6): stock management only

Only the flow of products is shown (stock, sales as quantities, inventory, stock reports). Sales, customers, prescriptions, orders and payments are hidden ("en cours de mise à jour"), with their data kept. Switch: `FULL_SHOP` in `js/features.js`.

### OptiStock — full shop management (v1.4–1.5, hidden for now)

Stock, customers, prescriptions (one shop computer only), direct sales, custom orders and payments in instalments. Dashboard (Accueil) and sales reports by day, month or year, with Excel and PDF export (v1.5).
Tests: `tests/e2e-shop.mjs` and `tests/e2e-shop-sync.mjs` (same setup as `tests/e2e-accounts.mjs`).

#### Upgrade notes

Before the new version goes live, run `supabase/migrations/2026-12-24-gestion-magasin.sql` once in the Supabase SQL Editor (safe to run again).
Tests: `tests/sql/run-migration.sh <psql options>` and `tests/e2e-upgrade.mjs` (same test setup as `tests/e2e-accounts.mjs`).

## 8. Privacy and security summary

- Without a store account, all data stays on the device (IndexedDB). The Content-Security-Policy blocks every network connection except to the app's own address and, once configured, your Supabase project.
- With a store account, the store's data is also stored in your Supabase project, sent over HTTPS only, and readable by anyone with the store name, city and key. Database rules keep each store's data separate.
- There is no analytics, telemetry, third-party script or font.
- **There is no app password, by your choice.** Anyone who can use the unlocked phone can see and change the inventory. Browser storage is **not encrypted by this app**, so protect the phone with a screen lock.
- An encrypted backup uses AES-256-GCM with a key derived from your password by PBKDF2-SHA-256 with 600,000 iterations. A plain backup is readable by anyone who has the file.
- Restoring checks the file first: format, integrity checksum and consistency of every record. Replacing existing data requires typing `REMPLACER`, and a safety backup of the current data is downloaded first.
