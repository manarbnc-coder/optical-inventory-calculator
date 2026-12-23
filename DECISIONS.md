# Decisions to review

You asked me to make the remaining choices and record them for review. Each one can be changed. Items marked ⚠ deserve your attention first.

## Product

| # | Decision | Why | Alternative |
|---|---|---|---|
| 1 | **French interface**, including the default targets (Homme, Femme, Enfant, Unisexe) and types (Médical, Solaire). | You asked for French. | — |
| 2 | **One inventory open at a time.** Starting a new one closes the current one, with a warning if it is incomplete. A closed inventory is read-only. | Prevents counting into the wrong inventory. | Allow several open inventories (more complex). |
| 3 | ⚠ **Closed inventories cannot be reopened.** | History stays trustworthy. | Add a "reopen inventory" button if corrections after closing are needed. |
| 4 | **Entries are saved instantly.** *Terminer et enregistrer la zone* marks the location completed. | Nothing is lost if the phone dies mid-count. The button still finishes the whole zone, as required. | — |
| 5 | **A reopened location leaves the confirmed totals** until it is finished again. | Your rule: partially counted locations are not confirmed. | — |
| 6 | **The same brand, target and type twice in one location** asks to merge the quantities into one line. In different locations they stay separate and are summed in the totals. | Avoids duplicate lines without losing any quantity. | — |
| 7 | **Quantity: whole number from 0 to 999,999.** Capacity is informative only and never limits the quantity. | Your rules, plus a protection against typos. | — |
| 8 | **Brands and locations that were already counted are archived, not deleted**, so they stay in history. A location that has lines in the current inventory cannot be removed. | Configuration changes must never erase history. | — |
| 9 | **Renaming a brand or location also renames it in past reports.** | Usually wanted (fixing a typo). | Freeze names in each closed inventory (more data). |
| 10 | **Five tabs:** Accueil, Comptage, Calcul, Historique, Paramètres. "Nouvel inventaire" is on Accueil, and reports are inside Historique. | Seven tabs do not fit on a phone. | — |
| 11 | **Duplicate brand names** are detected ignoring case, accents, spaces, dashes and dots ("Ray-Ban" = "ray ban" = "RAYBAN"). | Prevents accidental duplicates. | ⚠ Two genuinely different brands that differ only by punctuation would be refused. Rename one slightly. |
| 11b | **Shop layout chosen when starting an inventory** (v1.1): numbers of zones (E), drawers (D) and sections per drawer (S). The app creates the missing standard locations, restores archived ones, and removes the extra ones: archived if they have history, deleted if not. Hand-made locations (for example V1) are kept and listed last. Every drawer has the same number of sections; for a drawer with a different count, add or remove its sections in Paramètres › Emplacements. | Your request: the real number of locations varies. Old reports stay complete. | Per-drawer section counts (a longer form). |
| 11c | **Calculator export + "Fichier prêt" window** (v1.2): the calculator exports the current result to Excel (7 sheets: result and filters, by brand, by target, by type, by location, detailed lines, not included). Every export now opens a window with **Enregistrer** (Downloads) and, where the phone supports it, **Partager…**. The file is only sent somewhere if the user picks an app in Partager. | Your report that exporting gave no file. Saving on a direct tap is more reliable on phones, and Partager is an alternative if Downloads is hard to find. | — |
| 12 | **Backup reminder** on Accueil if there has been no backup for 7 days. | Losing the phone means losing the data otherwise. | Change the delay. |

## Restore

| # | Decision | Why |
|---|---|---|
| 13 | ⚠ **Restore replaces all data** (it does not merge). If the phone already has data, you must type `REMPLACER`, and a safety backup of the current data is downloaded first. | Merging two databases (two open inventories, duplicate brands) is error-prone. Replacing, with a safety copy, is simple and never silent. |
| 14 | A backup is **checked completely before restoring**: format, SHA-256 integrity checksum, every reference and quantity, at most one open inventory. A failed restore changes nothing, because everything is written in one transaction. | Your requirement: validate first, never silently overwrite. |

## Technical

| # | Decision | Why |
|---|---|---|
| 15 | **Vanilla JavaScript, no framework, no build, no npm dependencies.** Excel, PDF and ZIP writers are small and built in (about 600 lines in total). | Smallest and longest-lasting option. Nothing to update for security. |
| 16 | **The PDF uses the built-in Helvetica font.** French accents work, but Arabic or Asian characters would print as "?". | No 100 KB+ embedded font. |
| 17 | **Excel import of brands** reads the first column of the first sheet (.xlsx). `.xls` (old format) is refused with a message to save as .xlsx or .csv. | Covers files from Excel and LibreOffice (tested). |
| 18 | **Hosting: public repository + free GitHub Pages** (your choice). App address: `https://manarbnc-coder.github.io/optical-inventory-calculator/`. Keep this address, because changing host later means moving the data with a backup. | No server. The repository holds only code, never data. |

## Security

| # | Decision |
|---|---|
| 19 | A strict **Content-Security-Policy**: only the app's own scripts, and network connections only to its own address (plus, once store accounts are configured, your Supabase project only). Even a bug could not send data elsewhere. |
| 20 | **No HTML injection:** all text (brand names and so on) is inserted as plain text. There is no `innerHTML` or `eval` anywhere. |
| 21 | **Encrypted backup:** AES-256-GCM, PBKDF2-SHA-256 with 600,000 iterations, random salt and IV, password of at least 8 characters. The password is never stored. |
| 22 | The app **refuses to run inside a frame**, to protect against another site embedding it. |
| 23 | Names are limited to 80 characters, and control characters are removed. |
| 24 | ⚠ **No app password, by your choice.** Anyone with the unlocked phone can read or change the inventory, and the browser storage is not encrypted by the app. Use a phone screen lock. |
| 25 | ⚠ **Shared origin on github.io.** Browser storage belongs to `https://<user>.github.io`. Any other site you publish on the same GitHub account could technically read this app's data. Do not publish untrusted pages on the same account, or use a separate GitHub account or custom domain for this app. |

## Store accounts (v1.3.0, at your request)

These change the original brief: a store's data now also goes online. Your answers: visible from any phone or computer; anyone can create an account; one account per store; existing data moves into a store; Supabase; offline counting that syncs later; recovery email; name + city.

| # | Decision | Why |
|---|---|---|
| 26 | **Off by default.** With no Supabase address in `js/config.js`, the app is the same local-only app as v1.2. Without logging in, the app also stays usable in local-only mode. | Nothing goes online until you configure it and someone logs in. |
| 27 | **One store = one account**, identified by name + city. Capitals, accents, spaces and punctuation are ignored ("optissimo / TUNIS" = "Optissimo / Tunis"). The database enforces uniqueness, not just the app. | Your rule, and it holds even with two phones signing up at once. |
| 28 | **Access control in the database (Row Level Security).** A store can read and write only its own rows; nobody can delete rows; anonymous visitors can only check if a name is taken and look up the login email. Tested on a real PostgreSQL 16. | Safe even if someone modifies the app. |
| 29 | **Keys** have 8–72 characters, are stored hashed by Supabase, and travel only over HTTPS. The app only ever holds the public key; the configuration tool refuses the secret key. | Standard Supabase security. |
| 30 | **Sync:** every change is noted on the phone in the same save as the change itself, then sent in a batch (2 s later, when Internet returns, every minute, and when the app is reopened). Then changes from other phones are received. | Counting never waits for the network, and nothing is lost offline. |
| 31 | ⚠ **Conflicts:** different lines from two phones add up normally. If two phones change the **same line**, the last one **sent** wins. | Simple and predictable. Merging the same line automatically could double-count. |
| 32 | ⚠ **Two inventories started on two phones without Internet** both become "in progress". The home screen shows a warning and History lets you close one. | Nothing is closed or deleted automatically. |
| 33 | **Logging in on a phone that already has its own data:** if the store is empty online, the phone's data moves into it (after confirmation). If the store already has data, a backup file is required first, then you type REMPLACER. Data is never merged or overwritten silently. | Your "never silently overwrite" rule. |
| 34 | **Logging out** removes the store's data from that phone. It stays online. If changes are not yet sent, you are warned that they would be lost. | A phone handed to someone else shows nothing. |
| 35 | ⚠ **Recovery email is visible** to anyone who knows the store's name and city. It is needed to log in with name + city + key without a server of our own. Use the shop's professional email. | The alternative was an extra paid server. |
| 36 | ⚠ **Emails need a sending service.** Supabase's built-in email only reaches your own Supabase team (2 per hour). Until custom SMTP is set up, "Clé oubliée ?" shows a clear message, and "Confirm email" should stay off. See `docs/SUPABASE-SETUP.md`. | Supabase rule since September 2024. |
| 37 | ⚠ **Free plan pause** after a week with too little activity. Data is kept, and the project is restored from the dashboard. | Supabase free-tier rule. |
| 37b | **"Confirm email" is off** (your choice). A store can be created without checking its email. Turn it back on once an email-sending service (custom SMTP) is set up in Supabase; the app already handles confirmation. | Supabase's built-in email can't reach other shops. |
| 38 | A new key does not disconnect phones that are already connected. A phone that loses its connection asks for the key again, without losing pending changes. | Supabase behaviour. Log out a lost phone by changing the key, then it has to log in again once its session expires. |

## Verified by tests

Calculations:
- 9 unit tests.
- A randomized check of 300 random inventories × 75 filter combinations, compared against an independent count.

Report, backup and encryption unit tests: 8.

Browser tests: 29, covering all 14 scenarios from your brief:
- entries, empty location, reopening, the same brand in several locations, filters and exclusions;
- restart, offline mode, Excel and PDF content (read back with independent readers), backup and restore including the encrypted case and a wrong password;
- invalid quantities and duplicate brands, a simulated full storage, and corrupted or modified backup files.

Store accounts (v1.3.0): 5 sync unit tests; 6 security tests of `supabase/schema.sql` on a real PostgreSQL 16 (`tests/sql/run.sh`); 16 browser steps with several simulated phones and a simulated Supabase (`tests/e2e-accounts.mjs`): moving existing data, duplicate store, wrong key, offline counting, deletions, same-line conflict, another store's isolation, logout, lost key, expired connection, a phone with its own data, and email confirmation.

Not tested here: installation on a real Android phone, 

Real Supabase project (`tests/live-check.mjs`, 8 checks, all passing on 2026-12-23): store creation, sync between two phones including offline counting, another store blocked from reading, writing, changing or deleting, a duplicate store refused by the server, a wrong key, and logout then login again. That is the first thing to do once the app is online.
